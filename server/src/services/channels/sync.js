// Обмін з майданчиками у фоні (у цьому ж процесі сервера, як автозакриття змін; вимкнути: CHANNEL_SYNC_IN_PROCESS=0):
//  • щохвилини — замовлення, змінені з останньої перевірки (з запасом у кілька хвилин — нічого не загубиться);
//  • залишки й ціни товарів, що змінилися, — на майданчик (порівнюємо з тим, що вже відправили);
//  • раз на 6 годин — список товарів майданчика (нові товари, ручні зміни в кабінеті майданчика);
//  • вигрузка товарів EBox на Prom — імпорт файлу товарів, коли є що відправити (export.js).
// Помилка — наступна спроба пізніше: 1, 2, 4… до 30 хвилин.
import { db, nowSql, parseSql } from "../../db.js";
import { loadProducts } from "../../lib/model.js";
import { D, sql2, sql3 } from "../../lib/money.js";
import { ChannelError } from "./prom.js";
import { adapter } from "./adapters.js";
import { accountFromRow, clientFor, upsertRemote, applyOfferMatch } from "./orders.js";
import { exportTick, exportStates, offerContext, qtyPrice, isMine, awaitingProm } from "./export.js";
import { networkHas } from "../billing/access.js";

const TICK = Number(process.env.CHANNEL_SYNC_MS || 60000);
const OVERLAP = 3 * 60 * 1000;
const FIRST_DAYS = 30;                       // перше підключення: замовлення за останні 30 днів
const PRODUCTS_EVERY = 6 * 3600 * 1000;
const running = new Set();

// ---------- товари майданчика ----------
// Новий товар Prom зіставився з товаром EBox, який EBox уже відправляв на Prom, — отже, його створив EBox
async function sentByUs(trx, acc, productId) {
  if (!productId) return false;
  const r = await trx("channel_exports").where({ account_id: acc.id, product_id: productId, state: "on" })
    .where((w) => w.whereNotNull("sent_hash").orWhereNotNull("queued_hash")).first("id");
  return !!r;
}
const AWAIT_EVERY = Number(process.env.EXPORT_AWAIT_MS ?? 5 * 60 * 1000);   // поки відправлених товарів ще немає серед товарів Prom — дивимось частіше
// full — увесь список товарів Prom. Лише змінені після минулого разу (last_modified_from) Prom віддає не всі: товари,
// створені чи оновлені імпортом файлу, у такому списку можуть не з'явитись — тож після імпорту, поки чекаємо нові
// товари, і раз на кілька годин забираємо увесь список.
// однакові значення з бази й з майданчика: ціна й кількість — як числа (500 і "500.00"), так/ні — як 1/0, решта — текстом
const NUMERIC = new Set(["price", "quantity", "pushed_qty", "pushed_price"]);
const same = (key, a, b) => {
  if (a === null || a === undefined || b === null || b === undefined) return (a ?? null) === (b ?? null);
  if (typeof a === "boolean" || typeof b === "boolean") return Number(a) === Number(b);
  if (NUMERIC.has(key)) return Number(a) === Number(b);
  return String(a) === String(b);
};

export async function pullProducts(acc, api, { full: wantFull = false } = {}) {
  const started = new Date();
  const full = wantFull || !acc.products_at;
  const ad = adapter(acc.kind);
  const list = await api.products(full ? null : new Date(parseSql(acc.products_at) - OVERLAP));
  const seen = new Set();
  // Наявні товари підключення — одним запитом (а не запит на кожен товар): на 20 000 товарів обмін тривав ~10 с і роздував
  // пам'ять сервера. Змінене записуємо пачками; що не змінилось — не чіпаємо.
  const existing = new Map((await db("channel_offers").where({ account_id: acc.id })).map((r) => [r.remote_id, r]));
  // зіставлення за артикулом / id з файлу — по пам'яті (як autoMatch, але без двох запитів на кожен товар)
  const ids = new Set(), bySku = new Map(), byCode = new Map();
  for (const r of await db("products").where({ network_id: acc.network_id }).select("id", "sku", "code").orderBy("id")) {
    ids.add(r.id);
    if (r.sku && !bySku.has(r.sku)) bySku.set(r.sku, r.id);
    if (r.code && !byCode.has(r.code)) byCode.set(r.code, r.id);
  }
  const match = (o) => {
    const own = /^EB(\d+)$/.exec(String(o.external_id || "").trim());
    if (own && ids.has(Number(own[1]))) return Number(own[1]);
    const keys = [o.external_id, o.sku].map((x) => String(x || "").trim()).filter(Boolean);
    for (const k of keys) if (bySku.has(k)) return bySku.get(k);
    for (const k of keys) if (byCode.has(k)) return byCode.get(k);       // код товару EBox = артикул на майданчику
    return null;
  };
  const changed = [], fresh = [];
  for (const raw of list) {
    const o = ad.mapOffer(raw);
    if (!o.remote_id || seen.has(o.remote_id)) continue;
    seen.add(o.remote_id);
    const row = { ...o, price: o.price === null ? null : sql2(o.price), quantity: o.quantity === null ? null : sql3(o.quantity), gone: o.status === "deleted" };
    const old = existing.get(o.remote_id);
    const pid = !old || (!old.product_id && !old.match) ? match(o) : null;
    if (!old && !pid) { fresh.push({ ...row, updated_at: nowSql(), account_id: acc.id, product_id: null, match: "", ebox: false }); continue; }
    // знайшовся товар EBox — зіставляємо в окремій транзакції (відкриті замовлення з цим товаром теж його отримують)
    if (pid) {
      await db.transaction(async (trx) => {
        const ebox = await sentByUs(trx, acc, pid);
        if (!old) { await trx("channel_offers").insert({ ...row, updated_at: nowSql(), account_id: acc.id, product_id: pid, match: "auto", ebox }); return; }
        const patch = { ...row, updated_at: nowSql(), product_id: pid, match: "auto", ...(ebox ? { ebox: true } : {}) };
        await trx("channel_offers").where({ id: old.id }).update(patch);
        await applyOfferMatch(trx, acc, { ...old, ...patch });
      });
      continue;
    }
    // залишок на майданчику змінили не ми (вручну в кабінеті) — наступного разу відправимо свій знову
    const drift = old.pushed_qty !== null && row.quantity !== null && !D(old.pushed_qty).eq(D(row.quantity));
    const patch = { ...row, ...(drift ? { pushed_qty: null } : {}) };
    if (Object.keys(patch).some((k) => !same(k, old[k], patch[k]))) changed.push([old.id, { ...patch, updated_at: nowSql() }]);
  }
  for (let i = 0; i < fresh.length; i += 200) await db("channel_offers").insert(fresh.slice(i, i + 200));
  for (let i = 0; i < changed.length; i += 200) {
    await db.transaction(async (trx) => { for (const [id, patch] of changed.slice(i, i + 200)) await trx("channel_offers").where({ id }).update(patch); });
  }
  // повний список: чого в ньому немає — видалено з майданчика
  if (full) {
    const gone = (await db("channel_offers").where({ account_id: acc.id, gone: false }).select("id", "remote_id")).filter((r) => !seen.has(r.remote_id));
    for (let i = 0; i < gone.length; i += 500) await db("channel_offers").whereIn("id", gone.slice(i, i + 500).map((r) => r.id)).update({ gone: true });
  }
  await db("channel_accounts").where({ id: acc.id }).update({ products_at: nowSql(started) });
  return list.length;
}

// ---------- залишки й ціни на майданчик ----------
// Залишок для майданчика = на складах магазинів підключення мінус відкладене їхніми відкритими замовленнями (ціле, не менше 0).
// Відправляємо лише коли ввімкнено «Керувати товарами з EBox» (ціна й залишок разом); прибраний з вигрузки товар, який
// створив EBox, — завжди залишок 0 («немає в наявності»), щоб його не продали.
// onlyIds — лише ці товари майданчика (вікно показує сторінку, а не весь каталог)
export async function desiredOffers(acc, trx = db, onlyIds = null) {
  let q = trx("channel_offers").where({ account_id: acc.id, gone: false }).whereNotNull("product_id");
  if (onlyIds) q = q.whereIn("id", onlyIds.length ? onlyIds : [0]);
  const offers = await q;
  if (!offers.length) return [];
  const ctx = await offerContext(acc, trx);
  if (!ctx.store) return [];
  const products = new Map((await loadProducts(trx, [...new Set(offers.map((o) => o.product_id))])).map((p) => [p.id, p]));
  const states = await exportStates(acc.id, trx);
  const out = [];
  for (const of of offers) {
    const p = products.get(of.product_id);
    if (!p) continue;
    const { qty, price } = qtyPrice(ctx, p);
    const st = states.get(p.id);
    const mine = isMine(of);
    if (st === "off" && mine) out.push({ offer: of, product: p, qty: 0, price, off: true });
    else out.push({ offer: of, product: p, qty, price });
  }
  return out;
}

export async function pushOffers(acc, api) {
  const ad = adapter(acc.kind);
  const items = [], done = [];
  for (const { offer, qty, price, off } of await desiredOffers(acc)) {
    const stock = acc.manage || off, prices = acc.manage && !off;
    if (!stock) continue;
    const want = {}, upd = {};
    if (stock && qty !== null && (offer.pushed_qty === null || !D(offer.pushed_qty).eq(qty))) {
      want.qty = qty;
      Object.assign(upd, { pushed_qty: sql3(qty), quantity: sql3(qty) });
    }
    if (prices && price.gt(0) && (offer.pushed_price === null || !D(offer.pushed_price).eq(price))) {
      want.price = price;
      Object.assign(upd, { pushed_price: sql2(price), price: sql2(price) });
    }
    if (!Object.keys(want).length) continue;
    const it = ad.item(offer.remote_id, want, offer);
    // «Під замовлення» і послуги продавець налаштував сам — наявність не чіпаємо (Prom)
    if (it.presence) upd.presence = it.presence;
    items.push(it); done.push([offer.id, ad.itemKey(it), upd]);
  }
  if (!items.length) return 0;
  const errors = await api.editProducts(items);
  const failed = new Set(Object.keys(errors || {}).map(String));
  for (const [id, key, upd] of done) if (!failed.has(key)) await db("channel_offers").where({ id }).update(upd);
  return items.length - failed.size;
}

// ---------- одне підключення ----------
export async function syncAccount(accOrId, { products = false } = {}) {
  const acc = typeof accOrId === "object" ? accOrId : accountFromRow(await db("channel_accounts").where({ id: accOrId }).first());
  if (!acc || running.has(acc.id)) return null;
  running.add(acc.id);
  const started = new Date();
  const stats = { orders: 0, created: 0, products: null, pushed: 0 };
  try {
    const api = clientFor(acc);
    const initial = !acc.orders_cursor;
    const since = initial ? new Date(Date.now() - FIRST_DAYS * 86400000) : new Date(parseSql(acc.orders_cursor) - OVERLAP);
    const list = (await api.ordersSince(since)).sort((a, b) => Number(a.id) - Number(b.id));
    for (const raw of list) {
      const r = await db.transaction((trx) => upsertRemote(trx, acc, raw, { initial }));
      if (r) { stats.orders++; if (r.created) stats.created++; }
    }
    // нові замовлення приймає лише працівник (і вказує параметри посилки — тоді створюється ТТН), самі не підтверджуємо
    await db("channel_accounts").where({ id: acc.id }).update({ orders_cursor: nowSql(started) });
    const age = acc.products_at ? Date.now() - parseSql(acc.products_at) : Infinity;
    const awaiting = age > AWAIT_EVERY && await awaitingProm(acc);
    if (products || age > PRODUCTS_EVERY || awaiting) {
      stats.products = await pullProducts(acc, api, { full: age > PRODUCTS_EVERY || awaiting });
      acc.products_at = nowSql();
    }
    // вигрузка товарів EBox (Prom): імпорт файлу товарів; щойно завершився — забираємо створені товари, щоб зіставити їх
    const ex = await exportTick(acc, api);
    stats.export = ex;
    if (ex.pull) { stats.products = await pullProducts(acc, api, { full: true }); acc.products_at = nowSql(); }
    stats.pushed = await pushOffers(acc, api);
    await db("channel_accounts").where({ id: acc.id }).update({ synced_at: nowSql(), last_error: null, error_at: null, fails: 0, next_try_at: null });
    return stats;
  } catch (e) {
    const fails = Number(acc.fails || 0) + 1;
    const wait = Math.min(30, 2 ** (fails - 1)) * 60000;
    const msg = e instanceof ChannelError ? e.message : String(e?.message || e);
    if (!(e instanceof ChannelError)) console.error(new Date().toISOString(), "синхронізація майданчика", acc.id, e);
    await db("channel_accounts").where({ id: acc.id }).update({ last_error: msg.slice(0, 500), error_at: nowSql(), fails, next_try_at: nowSql(new Date(Date.now() + wait)) });
    throw e;
  } finally {
    running.delete(acc.id);
  }
}

async function tick() {
  const now = nowSql();
  const rows = await db("channel_accounts").where({ enabled: true }).where((q) => q.whereNull("next_try_at").orWhere("next_try_at", "<=", now));
  for (const r of rows) {
    // продажі онлайн не входять у тариф власника мережі — обмін на паузі (підключення й дані зберігаються)
    if (!(await networkHas(r.network_id, "online"))) continue;
    try { await syncAccount(accountFromRow(r)); } catch { /* записано в last_error */ }
  }
}

export function startChannelSync() {
  if (process.env.CHANNEL_SYNC_IN_PROCESS === "0") return;
  let busy = false;
  setInterval(async () => {
    if (busy) return;
    busy = true;
    try { await tick(); } catch (e) { console.error(new Date().toISOString(), "синхронізація майданчиків:", e); }
    finally { busy = false; }
  }, TICK).unref();
}
export const isSyncing = (id) => running.has(id);
// Перед показом товарів майданчика — звірити їх із майданчиком: увесь список заново (чого немає — видалено з майданчика).
// Не частіше, ніж раз на VERIFY_EVERY; іде обмін чи відправлення — пропускаємо (список і так оновлюється).
const VERIFY_EVERY = Number(process.env.OFFERS_VERIFY_MS ?? 20000);
const verified = new Map();
export async function verifyOffers(acc) {
  if (Date.now() - (verified.get(acc.id) || 0) < VERIFY_EVERY) return { skipped: true };
  const r = await withAccount(acc.id, async () => {
    const n = await pullProducts(acc, clientFor(acc), { full: true });
    verified.set(acc.id, Date.now());
    return { total: n };
  });
  return r || { skipped: true };
}
// Зробити щось із підключенням, поки обмін з ним не йде (і не дати обміну стартувати посередині); зайнято — null
export async function withAccount(id, fn) {
  if (running.has(id)) return null;
  running.add(id);
  try { return await fn(); } finally { running.delete(id); }
}
