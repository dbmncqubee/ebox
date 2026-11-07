// Вигрузка товарів EBox на майданчик (поки Prom).
//
// Як це працює:
//  • власник обирає товари EBox, які продаються на Prom (таблиця channel_exports);
//  • EBox віддає файл товарів у форматі YML за секретним посиланням /feeds/prom/<токен>.xml — назва, опис, ціна,
//    залишок, артикул і фото (за посиланнями /feeds/prom/<токен>/img/<фото>.jpg; webp перетворюється на jpg);
//  • власник натискає «Відправити на Prom» (export-job.js): EBox зберігає вибір, видаляє з Prom прибрані товари і запускає
//    на Prom імпорт файлу через API (Prom виконує лише один імпорт водночас); змінилися назва, опис, фото чи категорія
//    вже відправлених товарів — новий імпорт EBox запускає сам (sync.js → exportTick), якщо ввімкнено «Керувати товарами»;
//  • кожен товар — у групі Prom своєї категорії EBox (prom-groups.js), без категорії — у «Товари з EBox»;
//  • id товару у файлі — «EB» + номер товару EBox: створений імпортом товар Prom сам зіставляється з товаром EBox,
//    і далі залишок і ціна йдуть на Prom щохвилини (sync.js → pushOffers), без чекання імпорту;
//  • товар прибрали з вигрузки або видалили з EBox — EBox видаляє його з Prom (якщо Prom не дає видалити — приховує:
//    «немає в наявності», залишок 0) і більше його не чіпає.
// Товар, який уже був на Prom раніше (зіставлений з іншим товаром Prom), у файл не потрапляє — його ціна й залишок
// і так оновлюються, а назву, опис і фото такого товару власник веде в кабінеті Prom (щоб не створити дубль).
import { version } from "../../lib/versions.js";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { db, nowSql, parseSql } from "../../db.js";
import { config } from "../../config.js";
import { t } from "../../lib/i18n.js";
import { D, ZERO } from "../../lib/money.js";
import { kyiv } from "../../lib/time.js";
import { Store, loadProducts, priceOf, promoPrice } from "../../lib/model.js";
import { photoDir } from "../../lib/photos.js";
import { accountStores, reservedIn, clientFor, accountFromRow } from "./orders.js";
import { adapter } from "./adapters.js";
import { ChannelError } from "./prom.js";
import { DEFAULT_CAT, syncTree, fileCategories, categoryLinks, wrongGroup } from "./prom-groups.js";
import { categoryTree } from "../categories.js";
import { feedParams, paramsOf } from "../../lib/params.js";

// Між імпортами — невелика пауза. Prom дозволяє лише один імпорт водночас: поки попередній триває, новий він не приймає
// («обмеження на запуск одночасних імпортів») — тоді EBox чекає й пробує знову (BUSY_RETRY).
const GAP = () => Number(process.env.PROM_IMPORT_GAP_MS ?? 10 * 60000);
const BUSY_RETRY = () => Number(process.env.PROM_BUSY_RETRY_MS ?? 2 * 60000);
const FAIL_RETRY = () => Number(process.env.PROM_FAIL_RETRY_MS ?? 10 * 60000);
const BUSY_RE = /одночасн|одновремен|concurrent|simultaneous|already (running|in progress)|вже (запущен|триває)|уже (запущен|идет)/i;
const MAX_RUN = 3 * 3600 * 1000;                                           // імпорт довше — вважаємо невдалим
export const LOST = () => Number(process.env.EXPORT_LOST_MS ?? 30 * 60000);   // товар так і не з'явився на Prom після імпорту
const MAX_PICTURES = 10;
export const offerId = (productId) => `EB${productId}`;
// Товар майданчика створив EBox: позначка ebox (з'явився на Prom після нашої відправки) або id «EB…» з файлу товарів
export const isMine = (o) => !!Number(o.ebox) || (!!o.product_id && o.external_id === offerId(o.product_id));
export const canExport = (kind) => !!adapter(kind).canExport;

// ---------- залишок і ціна для майданчика ----------
// Залишок = на складах магазинів підключення мінус відкладене їхніми відкритими замовленнями (ціле, не менше 0);
// ціна — та, що обрано для підключення (додаткова чи основна), за курсом магазину, що стоїть першим (з акцією, якщо діє)
export async function offerContext(acc, trx = db) {
  const storeIds = await accountStores(acc, trx);
  const stores = (await Promise.all(storeIds.map((id) => Store.load(id, trx)))).filter(Boolean);
  return { stores, store: stores[0] || null, kind: acc.price_kind === "main" ? "main" : "market",
    whs: new Set(stores.flatMap((s) => s.warehouseIds)), reserved: await reservedIn(trx, storeIds) };
}
export function qtyPrice(ctx, p) {
  let qty = null;
  if (!p.is_recipe) {
    const have = p.stocks.filter((s) => ctx.whs.has(s.warehouse_id)).reduce((a, s) => a.plus(D(s.quantity)), ZERO);
    qty = Math.max(0, have.minus(ctx.reserved.get(p.id) || ZERO).floor().toNumber());
  }
  const kind = ctx.kind || "market";
  const regular = ctx.store ? priceOf(p, ctx.store, kind) : D(kind === "market" && p.market_price != null ? p.market_price : p.sale_price);
  const promo = ctx.store ? promoPrice(p, ctx.store, kind) : null;
  return { qty, price: promo ?? regular, regular, promo: promo !== null };
}

// ---------- посилання ----------
const publicBase = () => config.PUBLIC_URL;
const isPublicBase = () => /^https:\/\//.test(publicBase()) && !/\/\/(localhost|127\.|0\.0\.0\.0|\[::1\])/.test(publicBase());
async function feedToken(acc) {
  if (acc.feed_token) return acc.feed_token;
  const token = crypto.randomBytes(20).toString("hex");
  await db("channel_accounts").where({ id: acc.id }).whereNull("feed_token").update({ feed_token: token });
  const row = await db("channel_accounts").where({ id: acc.id }).first("feed_token");
  acc.feed_token = row.feed_token;
  return acc.feed_token;
}
const feedUrl = (token) => `${publicBase()}/feeds/prom/${token}.xml`;
const photoExt = (filename) => (/\.(png|gif)$/i.test(filename) ? path.extname(filename).toLowerCase() : ".jpg");
const pictureUrl = (token, ph) => `${publicBase()}/feeds/prom/${token}/img/${ph.id}${photoExt(ph.filename)}`;

// ---------- що вигружається ----------
// Усі рядки вигрузки підключення з товарами, фото, залишком і ціною.
// kind: on — у файлі як «в наявності»; off — у файлі як «немає» (якщо вже був на Prom); linked — уже є на Prom інший товар
async function exportItems(acc, trx = db, { onlyIds = null } = {}) {
  let q = trx("channel_exports").where({ account_id: acc.id });
  if (onlyIds) q = q.whereIn("product_id", onlyIds.length ? onlyIds : [0]);
  const rows = await q;
  if (!rows.length) return [];
  const ids = rows.map((r) => r.product_id);
  const products = new Map((await loadProducts(trx, ids)).map((p) => [p.id, p]));
  const photos = new Map();
  for (const ph of await trx("product_photos").whereIn("product_id", ids).orderBy("order").orderBy("id").select("id", "product_id", "filename")) {
    if (!photos.has(ph.product_id)) photos.set(ph.product_id, []);
    photos.get(ph.product_id).push(ph);
  }
  // товари Prom, зіставлені з цими товарами EBox: свій (EB…) чи чужий (був на Prom до вигрузки)
  const offers = new Map();
  for (const o of await trx("channel_offers").where({ account_id: acc.id, gone: false }).whereIn("product_id", ids)) {
    const mine = isMine(o);
    const cur = offers.get(o.product_id);
    if (!cur || (mine && !cur.mine)) offers.set(o.product_id, { ...o, mine });
  }
  const ctx = await offerContext(acc, trx);
  const tree = new Map((await categoryTree(acc.network_id, trx)).map((c) => [c.id, c]));
  return rows.filter((r) => products.has(r.product_id)).map((r) => {
    const p = products.get(r.product_id);
    const offer = offers.get(p.id) || null;
    const pics = (photos.get(p.id) || []).slice(0, MAX_PICTURES);
    const it = { row: r, product: p, photos: pics, offer, linked: !!offer && !offer.mine, ...qtyPrice(ctx, p),
      hash: contentHash(p, pics, tree.get(p.category_id)) };
    // відправити: ще не відправлений (чи вибраний знову); змінився зміст — лише коли EBox керує товарами
    it.pending = r.state === "on" && !it.linked && (r.sent_hash === null || (acc.manage && r.sent_hash !== it.hash));
    return it;
  });
}
// Відбиток змісту, який Prom бере лише з файлу (назва, опис, артикул і код товару, фото, категорія, характеристики).
// Ціна й залишок — окремо, щохвилини.
function contentHash(p, pics, cat) {
  const s = JSON.stringify([p.name, p.description || "", p.sku, ...(p.code ? [p.code] : []), p.unit, pics.map((ph) => ph.id), ...(cat ? [cat.id, cat.path] : []), ...paramsOf(p)]);
  return crypto.createHash("sha1").update(s).digest("hex");
}
const inFeed = (it) => !it.linked && (it.row.state === "on" || (it.row.state === "off" && it.row.sent_hash));
const isPending = (it) => it.pending;

// ---------- файл товарів (YML) ----------
const esc = (s) => String(s ?? "").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "")
  .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");
const cdata = (html) => `<![CDATA[${String(html).replace(/]]>/g, "]]]]><![CDATA[>")}]]>`;
// опис у EBox — звичайний текст: абзаци й рядки → HTML
const descHtml = (text) => String(text || "").trim().split(/\n{2,}/).map((par) => `<p>${esc(par).replace(/\n/g, "<br>")}</p>`).join("");
// артикул Prom: до 25 символів — цифри, літери, - _ . / і пробіл
const vendorCode = (sku) => (/^[\p{L}\d\-_./ ]{1,25}$/u.test(String(sku || "")) ? String(sku) : "");
export async function buildFeed(acc) {
  const token = await feedToken(acc);
  const items = (await exportItems(acc)).filter(inFeed);
  const net = await db("networks").where({ id: acc.network_id }).first("name");
  // групи — знімок, зроблений перед запуском імпорту (snapshotGroups); товари без категорії — у «Товари з EBox»
  let fg = null;
  try { fg = JSON.parse(acc.feed_groups || "null"); } catch { fg = null; }
  const cats = fg?.cats?.length ? fg.cats : [{ id: DEFAULT_CAT, name: t("ch.exp_group_default"), parent: "" }];
  const target = fg?.target || {};
  const out = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE yml_catalog SYSTEM "shops.dtd">',
    `<yml_catalog date="${kyiv(new Date(), "%Y-%m-%d %H:%M")}">`,
    "<shop>",
    `<name>${esc(net?.name || "EBox")}</name>`,
    '<currencies><currency id="UAH" rate="1"/></currencies>',
    `<categories>${cats.map((c) => `<category id="${esc(c.id)}"${c.parent ? ` parentId="${esc(c.parent)}"` : ""}>${esc(c.name)}</category>`).join("")}</categories>`,
    "<offers>",
  ];
  for (const it of items) {
    const p = it.product, on = it.row.state === "on";
    const qty = on ? it.qty : 0;
    const available = on && (qty === null || qty > 0);
    const code = vendorCode(p.code) || vendorCode(p.sku);   // «Код товару» на Prom: свій код, якщо є, інакше артикул EBox
    // усе — українською: EBox веде назви й описи українською, тож і <name>, і <name_ua> (так само опис)
    out.push(`<offer id="${offerId(p.id)}" available="${available}" selling_type="r">`,
      `<name>${esc(p.name)}</name>`,
      `<name_ua>${esc(p.name)}</name_ua>`,
      `<categoryId>${esc(target[p.category_id] || DEFAULT_CAT)}</categoryId>`,
      ...(it.price.gt(0) ? [`<price>${it.price.toFixed(2)}</price>`] : []),
      ...(it.promo && it.price.gt(0) ? [`<oldprice>${it.regular.toFixed(2)}</oldprice>`] : []),
      "<currencyId>UAH</currencyId>",
      ...it.photos.map((ph) => `<picture>${esc(pictureUrl(token, ph))}</picture>`),
      ...(code ? [`<vendorCode>${esc(code)}</vendorCode>`] : []),
      ...(qty !== null ? [`<quantity_in_stock>${qty}</quantity_in_stock>`] : []),
      `<description>${cdata(descHtml(p.description || p.name))}</description>`,
      `<description_ua>${cdata(descHtml(p.description || p.name))}</description_ua>`,
      // характеристики — як на Prom: <param name="Об'єм">1 л</param>
      ...feedParams(p).map(([n, v]) => `<param name="${esc(n)}">${esc(v)}</param>`),
      "</offer>");
  }
  out.push("</offers>", "</shop>", "</yml_catalog>", "");
  return out.join("\n");
}

// Фото для Prom: лише товарів, які вигружаються цим підключенням; Prom приймає JPG, PNG, GIF — webp перетворюємо на jpg
let sharp = null;
export async function feedPhoto(token, file) {
  const m = /^(\d+)\.(jpg|png|gif)$/.exec(String(file || ""));
  if (!m || !/^[a-f0-9]{40}$/.test(String(token || ""))) return null;
  const acc = await db("channel_accounts").where({ feed_token: token }).first("id");
  if (!acc) return null;
  const ph = await db("product_photos as ph").join("channel_exports as e", "e.product_id", "ph.product_id")
    .where({ "ph.id": Number(m[1]), "e.account_id": acc.id }).first("ph.id", "ph.product_id", "ph.filename");
  if (!ph) return null;
  const src = path.join(photoDir(ph.product_id), ph.filename);
  if (!fs.existsSync(src)) return null;
  const ext = path.extname(ph.filename).toLowerCase();
  if ([".jpg", ".jpeg", ".png", ".gif"].includes(ext)) return { file: src, type: ext === ".png" ? "image/png" : ext === ".gif" ? "image/gif" : "image/jpeg" };
  // webp → jpg (один раз, далі — з кешу)
  const cache = path.join(config.STORAGE_DIR, "media", "feed-cache", `${ph.id}.jpg`);
  if (!fs.existsSync(cache)) {
    sharp ||= createRequire(import.meta.url)("sharp");
    fs.mkdirSync(path.dirname(cache), { recursive: true });
    await sharp(src).flatten({ background: "#ffffff" }).jpeg({ quality: 88 }).toFile(cache);
  }
  return { file: cache, type: "image/jpeg" };
}

// ---------- імпорт на Prom ----------
const RESULT_KEYS = ["total", "imported", "created", "updated", "not_changed", "actualized", "with_errors_count", "not_in_file_available"];
function resultOf(st) {
  const out = {};
  for (const k of RESULT_KEYS) if (Number.isFinite(Number(st?.[k])) && st[k] !== null && st[k] !== "") out[k] = Number(st[k]);
  const errs = Array.isArray(st?.errors) ? st.errors : [];
  out.errors = errs.slice(0, 5).map((e) => String(typeof e === "string" ? e : e?.message || e?.error || JSON.stringify(e)).slice(0, 200));
  // повна відповідь Prom — щоб було видно, чому товари не створились (показується у вікні вигрузки)
  out.raw = JSON.stringify(st ?? null).slice(0, 4000);
  return out;
}
const errText = (e) => (e instanceof ChannelError ? e.message : String(e?.message || e)).slice(0, 500);

// Перевірити запущений імпорт і, якщо є що відправити, запустити новий.
// Повертає { pull: true }, коли імпорт щойно завершився (треба забрати з Prom нові товари), або { started, wait }.
export async function exportTick(acc, api) {
  if (!canExport(acc.kind)) return {};
  if (acc.import_id) {
    let st = null;
    try { st = await api.importStatus(acc.import_id); }
    catch (e) {
      if (e instanceof ChannelError && e.auth) throw e;
      if (Date.now() - parseSql(acc.import_at) < MAX_RUN) return { running: true };
      st = { status: "FATAL", errors: [errText(e)] };
    }
    const s = String(st?.status || "").toUpperCase();
    const timeout = Date.now() - parseSql(acc.import_at) > MAX_RUN;
    const okSt = ["SUCCESS", "PARTIAL", "DONE", "COMPLETED", "FINISHED"].includes(s), badSt = ["FATAL", "ERROR", "FAILED", "FAIL"].includes(s);
    if (!okSt && !badSt && !timeout) {
      // ще триває: що Prom уже зробив (лічильники й стан) — видно в кроках відправлення й у «Остання відправка на Prom»
      const progress = resultOf(st);
      await db("channel_accounts").where({ id: acc.id }).update({ import_result: JSON.stringify(progress) });
      return { running: true, status: s, progress };
    }
    const ok = okSt;
    const result = resultOf(st);
    await db.transaction(async (trx) => {
      if (ok) await trx("channel_exports").where({ account_id: acc.id }).whereNotNull("queued_hash").update({ sent_hash: trx.raw("queued_hash") });
      await trx("channel_exports").where({ account_id: acc.id }).whereNotNull("queued_hash").update({ queued_hash: null });
      await trx("channel_accounts").where({ id: acc.id }).update({ import_id: null, import_status: ok ? (s === "PARTIAL" ? "partial" : "done") : "failed",
        import_done_at: nowSql(), import_result: JSON.stringify(result),
        import_error: ok ? null : (result.errors[0] || t(timeout ? "ch.exp_err_timeout" : "ch.exp_err_failed")).slice(0, 500) });
    });
    Object.assign(acc, { import_id: null });
    return { pull: ok };
  }
  const items = await exportItems(acc);
  const pending = items.filter(isPending);
  if (!pending.length) return {};
  // Prom щойно не прийняв запуск (попередній імпорт ще триває чи інша помилка) — чекаємо до import_retry_at
  const retryLeft = acc.import_retry_at ? parseSql(acc.import_retry_at) - Date.now() : 0;
  if (retryLeft > 0) return acc.import_status === "busy" ? { busy: true, wait: retryLeft } : { wait: retryLeft };
  const gapLeft = acc.import_at ? parseSql(acc.import_at) + GAP() - Date.now() : 0;
  if (gapLeft > 0) return { wait: gapLeft };
  const token = await feedToken(acc);
  await db.transaction(async (trx) => {
    for (const it of pending) await trx("channel_exports").where({ id: it.row.id }).update({ queued_hash: it.hash });
  });
  try {
    await snapshotGroups(acc, api, items);
    const id = await api.importUrl(feedUrl(token));
    await db("channel_accounts").where({ id: acc.id }).update({ import_id: id, import_status: "running", import_at: nowSql(), import_error: null, import_result: null, import_retry_at: null });
    Object.assign(acc, { import_id: id, import_at: nowSql() });
    return { started: true, count: pending.length };
  } catch (e) {
    await db("channel_exports").where({ account_id: acc.id }).update({ queued_hash: null });
    // токен без доступу до товарів — замовлення працюють, а вигрузка ні: показуємо це у вигрузці, а не як помилку підключення
    const msg = e instanceof ChannelError && e.auth ? t("ch.exp_err_scope") : errText(e);
    // Prom ще виконує попередній імпорт — це не помилка: товари підуть, щойно він закінчиться (EBox пробує знову сам)
    if (BUSY_RE.test(msg)) {
      const at = new Date(Date.now() + BUSY_RETRY());
      await db("channel_accounts").where({ id: acc.id }).update({ import_status: "busy", import_error: null, import_retry_at: nowSql(at) });
      Object.assign(acc, { import_status: "busy", import_retry_at: nowSql(at) });
      return { busy: true, wait: BUSY_RETRY(), message: msg };
    }
    // імпорт не запустився — двогодинна пауза тут ні до чого: спробуємо знову трохи згодом
    const at = new Date(Date.now() + FAIL_RETRY());
    await db("channel_accounts").where({ id: acc.id }).update({ import_status: "failed", import_done_at: nowSql(), import_error: msg, import_retry_at: nowSql(at) });
    Object.assign(acc, { import_status: "failed", import_retry_at: nowSql(at) });
    return { error: msg };
  }
}

// Групи для файлу — перед кожним імпортом: свіжі групи Prom (категорія EBox, яку Prom уже створив, отримує свій номер)
async function snapshotGroups(acc, api, items) {
  await syncTree(acc, api, { fresh: true }).catch(() => null);          // групи не віддались — пишемо, що знаємо
  const fc = await fileCategories(acc, items.filter(inFeed).map((it) => it.product.category_id));
  acc.feed_groups = JSON.stringify(fc);
  await db("channel_accounts").where({ id: acc.id }).update({ feed_groups: acc.feed_groups });
}

// ---------- для інтерфейсу ----------
// Підсумки вигрузки (скільки вигружається, вже на Prom, чекає відправлення) — на тисячах товарів це пів секунди, тож
// тримаємо їх, поки не змінились дані, з яких вони рахуються (lib/versions.js)
const SUMMARY_TABLES = ["products", "product_photos", "categories", "category_links", "channel_exports", "channel_offers"];
const summaries = new Map();
async function summary(acc) {
  const key = `${version(...SUMMARY_TABLES)}|${acc.manage ? 1 : 0}`;
  const hit = summaries.get(acc.id);
  if (hit?.key === key) return hit.value;
  const items = await exportItems(acc);
  const on = items.filter((it) => it.row.state === "on");
  const value = { on: on.length, linked: on.filter((it) => it.linked).length, on_prom: on.filter((it) => it.offer?.mine).length, pending: items.filter(isPending).length };
  if (key === `${version(...SUMMARY_TABLES)}|${acc.manage ? 1 : 0}`) summaries.set(acc.id, { key, value });
  return value;
}
export async function exportJson(acc) {
  const { on, linked, on_prom: onProm, pending } = await summary(acc);
  const gapLeft = acc.import_id ? 0 : Math.max(acc.import_at ? parseSql(acc.import_at) + GAP() - Date.now() : 0,
    acc.import_retry_at ? parseSql(acc.import_retry_at) - Date.now() : 0);
  let result = null;
  try { result = acc.import_result ? JSON.parse(acc.import_result) : null; } catch { /* порожньо */ }
  return {
    on, linked, on_prom: onProm, pending,
    feed_url: acc.feed_token ? feedUrl(acc.feed_token) : "",
    public_ok: isPublicBase(),
    import: { status: acc.import_id ? "running" : acc.import_status || "", at: acc.import_at ? kyiv(acc.import_at) : "",
      done_at: acc.import_done_at ? kyiv(acc.import_done_at) : "", error: acc.import_error || "", result },
    next_at: pending && gapLeft > 0 ? kyiv(new Date(Date.now() + gapLeft)) : "",
  };
}

// Рядки каталогу для вікна вибору: товари мережі (за пошуком) з позначкою, чи вони вигружаються
export async function catalogRows(acc, productIds) {
  const products = await loadProducts(db, productIds);
  const order = new Map(productIds.map((id, i) => [id, i]));
  products.sort((a, b) => order.get(a.id) - order.get(b.id));
  const rows = new Map((await db("channel_exports").where({ account_id: acc.id }).whereIn("product_id", productIds.length ? productIds : [0])).map((r) => [r.product_id, r]));
  const items = new Map((await exportItems(acc, db, { onlyIds: productIds })).map((it) => [it.product.id, it]));
  const offers = new Map();
  for (const o of await db("channel_offers").where({ account_id: acc.id, gone: false }).whereIn("product_id", productIds.length ? productIds : [0])) {
    if (!offers.has(o.product_id) || isMine(o)) offers.set(o.product_id, o);
  }
  const ctx = await offerContext(acc);
  const links = await categoryLinks(acc);
  // останній імпорт завершився понад LOST тому, і зараз нічого не імпортується — чого Prom не створив, того вже не буде
  const lost = !acc.import_id && !!acc.import_done_at && Date.now() - parseSql(acc.import_done_at) > LOST();
  return products.map((p) => {
    const r = rows.get(p.id), it = items.get(p.id), o = offers.get(p.id);
    const { qty, price } = qtyPrice(ctx, p);
    // стан на Prom: sent — уже на Prom; processing — відправлено, Prom ще створює; queued — чекає відправлення;
    // missing — імпорт давно завершився, а товару на Prom немає (Prom його не створив — причина у відповіді Prom);
    // linked — на Prom був свій товар ще до EBox; none
    let prom = "none";
    if (o) prom = isMine(o) ? "sent" : "linked";
    else if (r?.state === "on") prom = r.queued_hash ? "processing" : r.sent_hash ? (lost ? "missing" : "processing") : "queued";
    const pending = !!it && isPending(it);
    return { id: p.id, name: p.name, sku: p.sku, photo: p.photo, unit: p.unit, qty, price: price.toFixed(2),
      state: r?.state || null, prom, pending, remote_id: o?.remote_id || null, category_id: p.category_id || null, group_on_prom: o?.group_name || "",
      // Prom поклав товар не в ту групу (перевіряємо лише відправлене й уже створене на Prom)
      group_wrong: !!(o && isMine(o) && r?.state === "on" && !pending && wrongGroup(p.category_id, o, links)) };
  });
}

export async function misplacedCount(acc) {
  const links = await categoryLinks(acc);
  const rows = (await db("channel_exports as e").join("products as p", "p.id", "e.product_id")
    .where({ "e.account_id": acc.id, "e.state": "on" }).select("e.product_id", "p.category_id"));
  const cat = new Map(rows.map((r) => [r.product_id, r.category_id]));
  const offers = (await db("channel_offers").where({ account_id: acc.id, gone: false }).whereIn("product_id", [...cat.keys(), 0])).filter(isMine);
  return offers.filter((o) => wrongGroup(cat.get(o.product_id), o, links)).length;
}

// Додати товари до вигрузки / прибрати. Повертає, скільки змінилось, і товари, які треба видалити з Prom.
// category (не undefined) — категорія для доданих товарів (null — без категорії): товар переходить у неї й у EBox,
// а той, що вже на Prom, — у її групу на Prom
export async function setExport(acc, { add = [], remove = [], category }) {
  let added = 0, moved = 0;
  const removed = [];
  const links = await categoryLinks(acc);
  await db.transaction(async (trx) => {
    const valid = async (ids) => (ids.length ? (await trx("products").where({ network_id: acc.network_id }).whereIn("id", ids).select("id", "category_id")) : []);
    for (const { id: pid, category_id: was } of await valid(add)) {
      const changed = category !== undefined && (was || null) !== (category || null);
      if (changed) await trx("products").where({ id: pid }).update({ category_id: category || null });
      const old = await trx("channel_exports").where({ account_id: acc.id, product_id: pid }).first();
      if (old?.state === "on") {
        const there = await trx("channel_offers").where({ account_id: acc.id, product_id: pid, gone: false }).first();
        // уже вибраний, але на Prom його немає (Prom не створив) — вибрали й надіслали знову: відправимо ще раз
        if (!there && old.sent_hash && !old.queued_hash) { await trx("channel_exports").where({ id: old.id }).update({ sent_hash: null }); added++; }
        // інша категорія — товар переходить у її групу; та сама, але Prom тримає товар не в ній — відправити ще раз
        else if (there && !old.queued_hash && (changed || (isMine(there) && wrongGroup(category === undefined ? was : category, there, links)))) {
          await trx("channel_exports").where({ id: old.id }).update({ sent_hash: null }); moved++;
        }
        continue;
      }
      if (old) await trx("channel_exports").where({ id: old.id }).update({ state: "on", sent_hash: null, added_at: nowSql() });
      else await trx("channel_exports").insert({ account_id: acc.id, product_id: pid, state: "on", added_at: nowSql() });
      // залишок і ціну відправити знову; товар, який EBox колись видалив з Prom, знову зіставляється сам
      await trx("channel_offers").where({ account_id: acc.id, product_id: pid }).update({ pushed_qty: null, pushed_price: null });
      await trx("channel_offers").where({ account_id: acc.id, external_id: offerId(pid) }).whereNull("product_id").update({ match: "" });
      added++;
    }
    for (const { id: pid } of await valid(remove)) {
      if (!(await trx("channel_exports").where({ account_id: acc.id, product_id: pid }).del())) continue;
      await trx("channel_offers").where({ account_id: acc.id, product_id: pid }).update({ pushed_qty: null, pushed_price: null });
      removed.push(pid);
    }
  });
  return { added, moved, removed };
}

// Видалити з Prom товари, які створив EBox (id «EB…»). Товари, що були на Prom раніше, не видаляємо — лише перестаємо їх вести.
// Prom не дав видалити — приховуємо («немає в наявності», залишок 0). Після цього EBox цей товар Prom більше не чіпає.
export async function deleteOnProm(acc, api, productIds, trx = db) {
  const out = { deleted: 0, hidden: 0, kept: 0 };
  if (!productIds.length) return out;
  const all = await trx("channel_offers").where({ account_id: acc.id, gone: false }).whereIn("product_id", productIds);
  const offers = all.filter(isMine);
  out.kept = new Set(all.filter((o) => !isMine(o)).map((o) => o.product_id)).size;
  if (!offers.length) return out;
  const r = await api.deleteProducts(offers.map((o) => o.remote_id));
  for (const o of offers) {
    // Prom не підтвердив видалення — перевіряємо, чи товар справді лишився на Prom
    let del = r.deleted.includes(String(o.remote_id));
    if (!del && api.exists) del = !(await api.exists(o.remote_id).catch(() => true));
    // видалено — зв'язок лишаємо (товар повернули у вигрузку — Prom відновить його, і EBox знову його впізнає);
    // приховано — EBox цей товар Prom більше не чіпає
    await trx("channel_offers").where({ id: o.id }).update(del ? { gone: true } : { product_id: null, match: "manual", presence: "not_available", quantity: 0 });
    if (del) out.deleted++; else out.hidden++;
  }
  return out;
}

// Товар видаляють з EBox: його товари на Prom, які створив EBox, — теж видалити.
// ownOffers — ДО видалення товару (потім зв'язку вже немає), deleteOffers — після (у фоні; помилки — лише в журнал сервера).
export async function ownOffers(productId) {
  return (await db("channel_offers").where({ product_id: productId, gone: false })).filter(isMine).map((o) => ({ id: o.id, account_id: o.account_id, remote_id: o.remote_id }));
}
export async function deleteOffers(offers) {
  for (const accountId of [...new Set(offers.map((o) => o.account_id))]) {
    const a = await db("channel_accounts").where({ id: accountId, enabled: true }).first();
    if (!a || !canExport(a.kind)) continue;
    const list = offers.filter((o) => o.account_id === accountId);
    try {
      const r = await clientFor(accountFromRow(a)).deleteProducts(list.map((o) => o.remote_id));
      for (const o of list) {
        const del = r.deleted.includes(String(o.remote_id));
        await db("channel_offers").where({ id: o.id }).update({ product_id: null, match: "manual", gone: del, ...(del ? {} : { presence: "not_available", quantity: 0 }) });
      }
    } catch (e) { console.error(new Date().toISOString(), "видалення товарів з Prom", accountId, e?.message || e); }
  }
}

// Товари, які EBox відправив на Prom, але ще не бачить серед товарів Prom (Prom створює їх із затримкою)
export async function awaitingProm(acc) {
  // після імпорту чекаємо нові товари не довше години — далі не перевіряємо щоп'ять хвилин (товар позначено «Prom не створив»)
  if (!acc.import_id && acc.import_done_at && Date.now() - parseSql(acc.import_done_at) > 3600000) return 0;
  const sent = await db("channel_exports").where({ account_id: acc.id, state: "on" }).where((w) => w.whereNotNull("sent_hash").orWhereNotNull("queued_hash")).select("product_id");
  if (!sent.length) return 0;
  const ids = sent.map((r) => r.product_id);
  const have = new Set((await db("channel_offers").where({ account_id: acc.id, gone: false }).whereIn("product_id", ids)).map((o) => o.product_id));
  return ids.filter((id) => !have.has(id)).length;
}

// Скільки товарів чекає відправлення на Prom (нові або змінені назва / опис / фото)
export async function pendingCount(acc) { return (await summary(acc)).pending; }

// Підготувати файл товарів: скільки товарів і фото піде на Prom; фото webp одразу перетворюємо (Prom забере швидше)
export async function prepareFeed(acc) {
  const token = await feedToken(acc);
  const items = (await exportItems(acc)).filter(inFeed);
  let photos = 0;
  for (const it of items) for (const ph of it.photos) { await feedPhoto(token, `${ph.id}${photoExt(ph.filename)}`); photos++; }
  return { count: items.length, photos, pending: items.filter(isPending).length };
}

// Стан вигрузки для залишків / цін: Map(product_id → "on" | "off")
export async function exportStates(accId, trx = db) {
  return new Map((await trx("channel_exports").where({ account_id: accId }).select("product_id", "state")).map((r) => [r.product_id, r.state]));
}
