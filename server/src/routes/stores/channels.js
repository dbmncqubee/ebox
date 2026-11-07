// «Продажі онлайн» (лише власник): підключення майданчиків (Prom, Rozetka) і їхні налаштування, зіставлення товарів,
// вигрузка товарів EBox на Prom. Замовлення з майданчиків — routes/stores/orders.js.
import { db, insert, nowSql } from "../../db.js";
import { namedRouter, getStore, requireUser, fail, badRequest, invalid, formErrors, textRule } from "../../lib/http.js";
import { t } from "../../lib/i18n.js";
import { D, num } from "../../lib/money.js";
import { kyiv } from "../../lib/time.js";
import { vaultEncrypt } from "../../lib/crypto.js";
import { loadProducts } from "../../lib/model.js";
import { findIds } from "../../lib/search.js";
import * as activity from "../../lib/activity.js";
import { ChannelError } from "../../services/channels/prom.js";
import { adapter, KINDS } from "../../services/channels/adapters.js";
import * as ord from "../../services/channels/orders.js";
import { syncAccount, isSyncing, desiredOffers, verifyOffers } from "../../services/channels/sync.js";
import * as exp from "../../services/channels/export.js";
import * as expJob from "../../services/channels/export-job.js";
import * as groups from "../../services/channels/prom-groups.js";
import { networkHas } from "../../services/billing/access.js";
import { categoryTree, categoryIdOf } from "../../services/categories.js";

const { router, get, post, del } = namedRouter();
const ago = (d) => (d ? kyiv(d) : "");

// ---------- Продажі онлайн (лише власник) ----------
async function accountJson(a, store) {
  const acc = ord.accountFromRow(a);
  const stat = await db("channel_offers").where({ account_id: a.id, gone: false })
    .select(db.raw("count(*) as total"), db.raw("sum(case when product_id is null then 0 else 1 end) as matched")).first();
  const open = Number((await db("orders").where({ account_id: a.id }).whereIn("status", ord.OPEN).count({ n: "id" }).first()).n);
  return {
    id: acc.id, kind: acc.kind, name: acc.name, title: acc.name || ord.sourceName(acc.kind), enabled: acc.enabled,
    route_mode: acc.route_mode, store_id: acc.store_id, store_ids: acc.store_ids.filter((id) => store.netStores.some((s) => s.id === id)),
    manage: acc.manage, bonus: acc.bonus, price_kind: acc.price_kind,
    synced: ago(acc.synced_at), products_at: ago(acc.products_at), error: acc.last_error || "", error_at: ago(acc.error_at), syncing: isSyncing(acc.id),
    offers: Number(stat?.total || 0), matched: Number(stat?.matched || 0), open,
    can_export: exp.canExport(acc.kind),
    exported: exp.canExport(acc.kind) ? Number((await db("channel_exports").where({ account_id: a.id, state: "on" }).count({ n: "id" }).first()).n) : 0,
    export_error: acc.import_error || "", export_running: !!acc.import_id,
  };
}

get("/channels", async (req, res) => {
  requireUser(req);
  const store = await getStore(req, { owner: true });
  const rows = await db("channel_accounts").where({ network_id: store.network_id }).orderBy("id");
  res.json({ ok: true, accounts: await Promise.all(rows.map((a) => accountJson(a, store))), kinds: KINDS,
    stores: store.netStores.map((s) => ({ id: s.id, name: s.name })), network: store.network.name, is_chain: store.isChain,
    bonus_on: !!store.network.bonus_enabled,
    plan_ok: await networkHas(store.network_id, "online") });
});

// Підключити / змінити: {id?, kind, name, token?, route_mode, store_id, store_ids[], manage, bonus, price_kind, enabled}
post("stores.channel_save", "/channels", async (req, res) => {
  const user = requireUser(req);
  const store = await getStore(req, { owner: true });
  const b = req.body || {};
  const old = b.id ? await db("channel_accounts").where({ id: Number(b.id), network_id: store.network_id }).first() : null;
  if (b.id && !old) return badRequest(res, t("err.bad_request"));
  const kind = old?.kind || (KINDS.includes(b.kind) ? b.kind : null);
  if (!kind) return badRequest(res, t("err.bad_request"));
  // один майданчик кожного виду на мережу
  if (!old && await db("channel_accounts").where({ network_id: store.network_id, kind }).first("id")) return badRequest(res, t("ch.err_exists", { name: adapter(kind).name }));
  const ad = adapter(kind);
  const [errors, err] = formErrors();
  const name = String(b.name || "").trim();
  textRule(err, "name", name, 120, false);
  const [secret, secretErrors] = ad.secretOf(b, old);
  for (const [k, key] of Object.entries(secretErrors)) err(k, key);
  const net = store.netStores.map((s) => s.id);
  const routeMode = b.route_mode === "stock" && net.length > 1 ? "stock" : "fixed";
  const storeIds = [...new Set((Array.isArray(b.store_ids) ? b.store_ids : []).map(Number))].filter((id) => net.includes(id));
  const storeId = net.includes(Number(b.store_id)) ? Number(b.store_id) : store.id;
  if (routeMode === "stock" && !storeIds.length) err("store_ids", "ch.err_stores");
  if (secret && !Object.keys(errors).length) {
    try { await ad.client(secret).check(); }
    catch (e) { if (e instanceof ChannelError) err(ad.authField, e.auth ? `ch.err_auth_${kind}` : "ch.err_check"); else throw e; }
  }
  if (Object.keys(errors).length) return invalid(res, errors);
  const row = { name, route_mode: routeMode, store_id: storeId, store_ids_json: JSON.stringify(storeIds),
    manage: b.manage !== false, bonus: !!b.bonus, price_kind: b.price_kind === "main" ? "main" : "market", enabled: b.enabled !== false,
    ...(secret ? { token_enc: vaultEncrypt(secret), last_error: null, error_at: null, fails: 0, next_try_at: null } : {}) };
  let id = old?.id;
  if (old) await db("channel_accounts").where({ id }).update(row);
  else id = await insert(db, "channel_accounts", { ...row, network_id: store.network_id, kind, created_at: nowSql() });
  await activity.log(db, store.id, user, old ? "channel.edit" : "channel.add", { name: name || ord.sourceName(kind) });
  // нове підключення — одразу забираємо товари й замовлення (у фоні: перше завантаження може бути довгим);
  // інша ціна для майданчика — одразу оновлюємо ціни там
  if (!old || secret) syncAccount(id, { products: true }).catch(() => {});
  else if ((old.price_kind || "market") !== row.price_kind) syncAccount(id).catch(() => {});
  res.json({ ok: true, id, message: t(old ? "ch.saved" : "ch.connected", { name: name || ord.sourceName(kind) }) });
});

// Яку ціну вивантажувати (основну чи додаткову) — з вікна «Товари» майданчика; ціни там оновлюються одразу
post("stores.channel_price", "/channels/:accId/price-kind", async (req, res) => {
  const user = requireUser(req);
  const store = await getStore(req, { owner: true });
  const a = await db("channel_accounts").where({ id: Number(req.params.accId), network_id: store.network_id }).first();
  if (!a) fail(404, t("err.bad_request"));
  const kind = req.body?.price_kind === "main" ? "main" : "market";
  if ((a.price_kind || "market") !== kind) {
    await db("channel_accounts").where({ id: a.id }).update({ price_kind: kind });
    await activity.log(db, store.id, user, "channel.edit", { name: a.name || ord.sourceName(a.kind) });
    syncAccount(a.id).catch(() => {});
  }
  res.json({ ok: true, price_kind: kind, message: t("price.saved", { price: t(kind === "main" ? "price.kind_main" : "price.kind_market").toLowerCase() }) });
});

post("stores.channel_sync", "/channels/:accId/sync", async (req, res) => {
  requireUser(req);
  const store = await getStore(req, { owner: true });
  const a = await db("channel_accounts").where({ id: Number(req.params.accId), network_id: store.network_id }).first();
  if (!a) fail(404, t("err.bad_request"));
  if (isSyncing(a.id)) return res.json({ ok: true, message: t("ch.sync_running") });
  try {
    const s = await syncAccount(ord.accountFromRow(a), { products: !!req.body?.products });
    res.json({ ok: true, stats: s, message: t("ch.synced", { orders: s?.created || 0, pushed: s?.pushed || 0 }) });
  } catch (e) {
    if (e instanceof ChannelError) return badRequest(res, e.message);
    throw e;
  }
});

del("stores.channel_delete", "/channels/:accId", async (req, res) => {
  const user = requireUser(req);
  const store = await getStore(req, { owner: true });
  const a = await db("channel_accounts").where({ id: Number(req.params.accId), network_id: store.network_id }).first();
  if (!a) fail(404, t("err.bad_request"));
  await db.transaction(async (trx) => {
    // відкриті замовлення лишаються в EBox (їх можна довести до кінця вручну), але вже без зв'язку з майданчиком
    await trx("channel_accounts").where({ id: a.id }).del();
    await activity.log(trx, store.id, user, "channel.delete", { name: a.name || ord.sourceName(a.kind) });
  });
  res.json({ ok: true, message: t("ch.deleted", { name: a.name || ord.sourceName(a.kind) }) });
});

// Пункт дерева й усі під ним (дерево вікна Prom: id — число або «p<номер>»)
function subtree(tree, id) {
  const out = new Set([String(id)]);
  for (const c of tree) if (c.parent_id !== null && out.has(String(c.parent_id))) out.add(String(c.id));
  return out;
}
// Категорія, обрана у вікні Prom: категорія EBox, група Prom «p<номер>» (стає категорією EBox) або «» — без категорії
async function targetCategory(store, acc, value) {
  const v = String(value ?? "");
  if (/^p.+/.test(v)) {
    try {
      const id = await groups.adoptGroup(acc, ord.clientFor(acc), v.slice(1));
      return id ? { id } : { error: true };
    } catch (e) { if (e instanceof ChannelError) return { error: true }; throw e; }
  }
  return categoryIdOf(store.network_id, value);
}

const OFFERS_PAGE = 100;
// Товари майданчика (вкладка «Товари Prom»): q — пошук за назвою / артикулом; filter = unmatched | matched | all; cat — категорія EBox (з підкатегоріями) за
// групою товару на Prom, «none» — товари в групах без категорії EBox; fresh=1 — спершу звірити з майданчиком
get("/channels/:accId/offers", async (req, res) => {
  requireUser(req);
  const store = await getStore(req, { owner: true });
  const a = await db("channel_accounts").where({ id: Number(req.params.accId), network_id: store.network_id }).first();
  if (!a) fail(404, t("err.bad_request"));
  const acc = ord.accountFromRow(a);
  let verify = null;
  if (req.query.fresh === "1" && !expJob.jobRunning(a.id)) {
    try {
      verify = await verifyOffers(acc);
      if (exp.canExport(acc.kind)) await groups.syncTree(acc, ord.clientFor(acc));
    } catch (e) { verify = { error: e instanceof ChannelError ? e.message : t("ch.err_unknown") }; }
  }
  const qtext = String(req.query.q || "").trim();
  // група Prom → категорія EBox або сама група Prom («p<номер>»), якої в EBox немає
  const tree = exp.canExport(acc.kind) ? await groups.promTree(acc, ord.clientFor(acc), { soft: true }) : await categoryTree(store.network_id);
  const path = new Map(tree.map((c) => [String(c.id), c.path]));
  const catOfGroup = new Map((await db("category_links").where({ account_id: a.id }).whereNot("prom_id", "")).map((l) => [l.prom_id, l.category_id]));
  const catOf = (o) => (!o.group_id ? null : catOfGroup.has(o.group_id) ? String(catOfGroup.get(o.group_id)) : path.has(`p${o.group_id}`) ? `p${o.group_id}` : null);
  // спершу незіставлені — їх треба зіставити
  let q = db("channel_offers").where({ account_id: a.id, gone: false }).orderByRaw("case when product_id is null then 0 else 1 end").orderBy("name");
  if (qtext) {
    const like = `%${qtext.replace(/[%_]/g, "")}%`;
    const pids = await findIds(store.network_id, qtext);
    q = q.where((w) => w.where("name", "like", like).orWhere("sku", "like", like).orWhere("external_id", "like", like).orWhere("remote_id", qtext)
      .orWhereIn("product_id", pids.length ? pids.slice(0, 500) : [0]));
  }
  if (req.query.filter === "unmatched") q = q.whereNull("product_id");
  else if (req.query.filter === "matched") q = q.whereNotNull("product_id");
  const all = await q;
  const cat = String(req.query.cat || "");
  const keep = cat && cat !== "none" ? subtree(tree, cat) : null;
  // сторінками по OFFERS_PAGE: вікно довантажує, коли гортають донизу (тисячі товарів не гальмують); found_ids — для «Вибрати всі»
  const found = all.filter((o) => (!cat ? true : cat === "none" ? !catOf(o) : keep.has(catOf(o))));
  const offset = Math.max(0, Number(req.query.offset) || 0);
  const offers = found.slice(offset, offset + OFFERS_PAGE);
  const next = offset + OFFERS_PAGE < found.length ? offset + OFFERS_PAGE : null;
  const want = new Map((await desiredOffers(acc, db, offers.map((o) => o.id))).map((d) => [d.offer.id, d]));
  const products = new Map((await loadProducts(db, offers.filter((o) => o.product_id).map((o) => o.product_id))).map((p) => [p.id, p]));
  const links = await groups.categoryLinks(acc);
  const rows = offers.map((o) => {
    const p = products.get(o.product_id), w = want.get(o.id), c = catOf(o);
    const mine = exp.isMine(o);
    return { id: o.id, remote_id: o.remote_id, name: o.name, sku: o.sku || o.external_id, image: o.image, status: o.status, presence: o.presence,
      group: o.group_name || "", category_id: c, category: c ? path.get(c) || "" : "", mine,
      // товар, який створив EBox, Prom тримає не в групі його категорії (скажімо, імпорт не оновлював групу)
      wrong: !!(mine && p && groups.wrongGroup(p.category_id, o, links)), want: mine && p ? path.get(String(p.category_id)) || t("ch.exp_group_default") : "",
      price: o.price === null ? null : D(o.price).toFixed(2), quantity: o.quantity === null ? null : num(o.quantity), match: o.match,
      product: p ? { id: p.id, name: p.name, sku: p.sku } : null,
      ebox_qty: w && w.qty !== null ? w.qty : null, ebox_price: w ? w.price.toFixed(2) : null };
  });
  if (offset) return res.json({ ok: true, offset, next, offers: rows });
  const counts = await db("channel_offers").where({ account_id: a.id, gone: false })
    .select(db.raw("count(*) as total"), db.raw("sum(case when product_id is null then 1 else 0 end) as unmatched")).first();
  // скільки товарів Prom у кожній категорії (для вибору категорії)
  const byCat = {};
  for (const o of await db("channel_offers").where({ account_id: a.id, gone: false }).select("group_id")) {
    const c = catOf(o);
    byCat[c ?? "none"] = (byCat[c ?? "none"] || 0) + 1;
  }
  res.json({ ok: true, verify, can_export: exp.canExport(acc.kind), categories: tree, by_category: byCat, offset, next, found: found.length,
    found_ids: found.map((o) => o.id), mine_ids: found.filter(exp.isMine).map((o) => o.id),
    wrong: exp.canExport(acc.kind) ? await exp.misplacedCount(acc) : 0,
    counts: { all: Number(counts?.total || 0), unmatched: Number(counts?.unmatched || 0), matched: Number(counts?.total || 0) - Number(counts?.unmatched || 0) },
    offers: rows });
});

// Дії з вибраними товарами Prom (вкладка «Товари Prom»): {ids: [id товару майданчика], action, category}
//  • category — перенести в категорію (у EBox; товари, які створив EBox, — і в її групу на Prom);
//  • delete — видалити з Prom (лише ті, що створив EBox; решта — були на Prom до EBox, їх видаляють у кабінеті).
post("stores.channel_offers_bulk", "/channels/:accId/offers/bulk", async (req, res) => {
  const user = requireUser(req);
  const { store, acc } = await exportAccount(req);
  const b = req.body || {};
  const ids = [...new Set((Array.isArray(b.ids) ? b.ids : []).map(Number).filter(Number.isInteger))].slice(0, 5000);
  const offers = ids.length ? await db("channel_offers").where({ account_id: acc.id, gone: false }).whereIn("id", ids) : [];
  const mine = [...new Set(offers.filter(exp.isMine).map((o) => o.product_id))];
  let job;
  if (b.action === "category") {
    const c = await targetCategory(store, acc, b.category);
    if (c.error) return badRequest(res, t("cat.err_parent"));
    const pids = [...new Set(offers.filter((o) => o.product_id).map((o) => o.product_id))];
    if (!pids.length) return badRequest(res, t("ch.offers_none_linked"));
    job = expJob.startExportJob(acc, { add: pids, category: c.id });
  } else if (b.action === "delete") {
    if (!mine.length) return badRequest(res, t("ch.offers_none_mine"));
    job = expJob.startExportJob(acc, { remove: mine });
    if (job) await activity.log(db, store.id, user, "channel.export", { name: acc.name || ord.sourceName(acc.kind), added: 0, removed: mine.length });
  } else return badRequest(res, t("err.bad_request"));
  if (!job) return badRequest(res, t("ch.exp_job_busy"));
  res.json({ ok: true, job });
});

// Зіставити товар майданчика з товаром EBox (product_id = null — «не продається через EBox», автоматично більше не зіставляється)
post("stores.channel_match", "/channels/:accId/offers/:offerId", async (req, res) => {
  requireUser(req);
  const store = await getStore(req, { owner: true });
  const a = await db("channel_accounts").where({ id: Number(req.params.accId), network_id: store.network_id }).first();
  const offer = a && await db("channel_offers").where({ id: Number(req.params.offerId), account_id: a.id }).first();
  if (!offer) fail(404, t("err.bad_request"));
  const pid = req.body?.product_id ? Number(req.body.product_id) : null;
  if (pid && !(await db("products").where({ id: pid, network_id: store.network_id }).first("id"))) return badRequest(res, t("err.product_missing"));
  await db.transaction(async (trx) => {
    await trx("channel_offers").where({ id: offer.id }).update({ product_id: pid, match: "manual", pushed_qty: null, pushed_price: null });
    if (pid) await ord.applyOfferMatch(trx, ord.accountFromRow(a), { ...offer, product_id: pid });
  });
  res.json({ ok: true, message: t(pid ? "ch.matched" : "ch.unmatched") });
});

// ---------- Вигрузка товарів EBox на майданчик (Prom) ----------
async function exportAccount(req) {
  requireUser(req);
  const store = await getStore(req, { owner: true });
  const a = await db("channel_accounts").where({ id: Number(req.params.accId), network_id: store.network_id }).first();
  if (!a || !exp.canExport(a.kind)) fail(404, t("err.bad_request"));
  return { store, acc: ord.accountFromRow(a) };
}
const EXPORT_PAGE = 150;
// Вкладка «Товари EBox» — товари мережі, яких ще немає на Prom (за пошуком): ще не відправлені, відправлені, але Prom
// їх ще не створив, і ті, яких Prom так і не створив. Товари, що вже на Prom, — у вкладці «Товари Prom».
async function exportList(store, acc, qtext) {
  const ids = await findIds(store.network_id, qtext);
  const there = new Set((await db("channel_offers").where({ account_id: acc.id, gone: false }).whereNotNull("product_id").select("product_id")).map((r) => r.product_id));
  return ids.filter((id) => !there.has(id));
}
get("/channels/:accId/export", async (req, res) => {
  const { store, acc } = await exportAccount(req);
  const ids = await exportList(store, acc, String(req.query.q || "").trim());
  // ?ids=1,2,3 — лише стан цих товарів (вікно оновлює показані рядки, поки йде відправлення: «Prom ще створює» → «На Prom»,
  // і такий рядок вікно прибирає — товар уже у вкладці «Товари Prom»)
  if (req.query.ids !== undefined) {
    const net = new Set((await findIds(store.network_id, "")));
    const only = String(req.query.ids).split(",").map(Number).filter((n) => Number.isInteger(n) && net.has(n)).slice(0, 1000);
    return res.json({ ok: true, items: await exp.catalogRows(acc, only) });
  }
  // found_ids — щоб вікно саме рахувало «Вибрати всі», не питаючи сервер на кожну галочку; список — сторінками
  const offset = Math.max(0, Number(req.query.offset) || 0);
  const page = await exp.catalogRows(acc, ids.slice(offset, offset + EXPORT_PAGE));
  if (offset) return res.json({ ok: true, offset, next: offset + EXPORT_PAGE < ids.length ? offset + EXPORT_PAGE : null, items: page });
  const todo = String(req.query.q || "").trim() ? (await exportList(store, acc, "")).length : ids.length;
  res.json({ ok: true, export: await exp.exportJson(acc), found: ids.length, found_ids: ids, todo,
    offset, next: EXPORT_PAGE < ids.length ? EXPORT_PAGE : null, job: expJob.exportJob(acc.id), items: page });
});
// «Відправити на Prom»: {add: [id…], remove: [id…], category} — зберегти вибір і відправити (кроки — GET …/export/job).
// category — категорія для add («як у товарі» — не передавати; null — без категорії): товар переходить у неї й у EBox
post("stores.channel_export", "/channels/:accId/export", async (req, res) => {
  const user = requireUser(req);
  const { store, acc } = await exportAccount(req);
  const b = req.body || {};
  const list = (v) => [...new Set(Array.isArray(v) ? v.map(Number).filter(Number.isInteger) : [])].slice(0, 20000);
  const add = list(b.add), remove = list(b.remove).filter((id) => !add.includes(id));
  let category;
  if (b.category !== undefined) {
    const c = await targetCategory(store, acc, b.category);
    if (c.error) return badRequest(res, t("cat.err_parent"));
    category = c.id;
  }
  const job = expJob.startExportJob(acc, { add, remove, category });
  if (!job) return badRequest(res, t("ch.exp_job_busy"));
  if (add.length || remove.length) await activity.log(db, store.id, user, "channel.export", { name: acc.name || ord.sourceName(acc.kind), added: add.length, removed: remove.length });
  res.json({ ok: true, job });
});
// Категорії для вікна Prom: категорії EBox і групи Prom, яких у EBox немає («p<номер>»); ?fresh=1 — групи наново з Prom
get("/channels/:accId/export/categories", async (req, res) => {
  const { store, acc } = await exportAccount(req);
  let error = "", categories;
  try { categories = await groups.promTree(acc, ord.clientFor(acc), { fresh: req.query.fresh === "1" }); }
  catch (e) { if (!(e instanceof ChannelError)) throw e; error = e.message; categories = await categoryTree(store.network_id); }
  res.json({ ok: true, categories, error });
});
post("stores.channel_export_dismiss", "/channels/:accId/export/job/dismiss", async (req, res) => {
  const { acc } = await exportAccount(req);
  expJob.dismissJob(acc.id);
  res.json({ ok: true });
});
get("/channels/:accId/export/job", async (req, res) => {
  const { acc } = await exportAccount(req);
  res.json({ ok: true, job: expJob.exportJob(acc.id) });
});

export default router;
