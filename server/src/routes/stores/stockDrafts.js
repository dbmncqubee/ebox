// Спільні незавершені документи «Запасів» (прихід, списання, інвентаризація).
// Документ, який хтось почав, бачать усі, кому дозволено цей вид документа: хто почав, хто ще працює, які товари й
// скільки вже додано — наживо («довгий» запит /stock/drafts-changes, як сторінка замовлень). Продовжити й провести
// може будь-хто з них. Кожна дія — операція з uid (повтор не задвоює) у журналі stock_draft_ops.
//
// Без зв'язку (програма для ПК, обрив у браузері) дії накопичуються на пристрої разом із версією документа, яку він
// бачив останньою (base), і приходять пачкою з позначкою offline. Злиття — по кожному товару:
//   * після base цей товар ніхто інший не змінював — дії застосовуються як є;
//   * змінювали — розбіжність: дії пачки чекають, документ показує обидва варіанти (хто що додав) і питає:
//       однакова кількість — «врахувати один раз» чи «кожне»; різна — «залишити одне з двох» чи «врахувати обидва».
//     Поки є розбіжності, документ не проводиться: нічого не губиться мовчки й не рахується двічі.
//   * документ тим часом провели чи видалили — дії пачки стають новим незавершеним документом-продовженням (з поміткою).
import crypto from "node:crypto";
import { db, insert, nowSql, parseSql } from "../../db.js";
import { namedRouter, getStore, requireUser, fail, badRequest } from "../../lib/http.js";
import { t } from "../../lib/i18n.js";
import { kyiv } from "../../lib/time.js";
import * as changes from "../../lib/changes.js";
import * as activity from "../../lib/activity.js";
import { postStockDoc } from "./stock.js";
import { findItems } from "./products.js";
import { categoryTree, withDescendants, whereInCategories } from "../../services/categories.js";
import { emptyState, applyOp, clone, lineOf, cleanHead, QTY_OPS, num, fix, resolveConflict as resolve } from "../../../../shared/stockDraft.js";

const { router, get, post } = namedRouter();
const KINDS = ["income", "transfer", "writeoff", "inventory"];
const PERM = { income: "stock_income", transfer: "stock_transfer", writeoff: "stock_writeoff", inventory: "stock_inventory" };
const TYPES = new Set(["add", "set", "del", "price", "head", "resolve"]);
const PRICE_KEYS = ["buy", "buyCur", "sale", "saleCur"];
const MAX_OPS = 2000;
const isMysql = db.client.config.client === "mysql2";
const busKey = (storeId) => `sd${storeId}`;
const nameOf = (user) => user?.short_name || user?.handle || "";
const canKind = (store, user, kind) => KINDS.includes(kind) && store.can(user, "stock_docs") && store.can(user, PERM[kind]);
const uniq = (a) => [...new Set(a.filter(Boolean))];
const prices = (l) => Object.fromEntries(PRICE_KEYS.map((k) => [k, l?.[k] ?? ""]));
const samePrices = (a, b) => PRICE_KEYS.every((k) => String(a[k] ?? "") === String(b[k] ?? ""));
const MAX_LINES = 1000;

// Що рахує інвентаризація: товари категорії (з підкатегоріями) або всі; без виробів і послуг (у них немає залишку)
async function scopeIds(store, st) {
  let q = db("products").where({ network_id: store.network_id, is_recipe: false }).whereNot("unit", "service");
  const cat = Number(st.head.scope) || 0;
  if (cat) q = whereInCategories(q, [...withDescendants(await categoryTree(store.network_id), cat)]);
  return (await q.orderBy("name").orderBy("id").select("id")).map((r) => r.id);
}
// Непораховані товари охоплення, у яких на складі документа щось є (їх «вважати нулем» змінить залишок)
async function restWithStock(store, st) {
  const have = new Set(st.lines.map((l) => l.id));
  const wh = store.warehouse(Number(st.head.wh) || null);
  const ids = (await scopeIds(store, st)).filter((id) => !have.has(id));
  const out = [];
  for (let i = 0; i < ids.length; i += 500) {
    out.push(...(await db("stock").whereIn("product_id", ids.slice(i, i + 500)).where({ warehouse_id: wh.id }).whereNot("quantity", 0).select("product_id")).map((r) => r.product_id));
  }
  return out;
}

function cleanOp(o) {
  if (!o || typeof o !== "object") return null;
  const uid = String(o.uid || "").slice(0, 40), type = String(o.type || "");
  if (!uid || !TYPES.has(type)) return null;
  const out = { uid, type };
  if (type === "head") { out.head = cleanHead(o.head || {}); return out; }
  if (type === "resolve") {
    out.conflict = String(o.conflict || "").slice(0, 60);
    out.pick = ["a", "b", "both"].includes(o.pick) ? o.pick : "a";
    return out;
  }
  out.id = Number(o.id);
  if (!Number.isInteger(out.id) || out.id <= 0) return null;
  if (type === "add") { out.d = fix(num(o.d)); if (o.top) out.top = true; }
  if (type === "set") out.qty = String(o.qty ?? "").trim().slice(0, 16);
  if (type === "price") for (const k of PRICE_KEYS) if (o[k] !== undefined && o[k] !== null) out[k] = String(o[k]).slice(0, 32);
  if ((type === "add" || type === "set") && o.init && typeof o.init === "object") out.init = prices(o.init);
  return out;
}

// Пачка дій без зв'язку: по кожному товару — застосувати або відкласти в розбіжність
async function mergeOffline(trx, d, st, ops, { src, base, who, ver, ev }) {
  const byProduct = new Map();
  for (const o of ops) {
    if (o.type === "head") { applyOp(st, o, who); ev(o); continue; }       // дата, коментар… — пізніша зміна
    if (o.type === "resolve") { const pid = resolve(st, o, who); ev(o, pid ? { product_id: pid, after_json: JSON.stringify(lineOf(st, pid)) } : { applied: false }); continue; }
    if (!byProduct.has(o.id)) byProduct.set(o.id, []);
    byProduct.get(o.id).push(o);
  }
  if (!byProduct.size) return;
  const pids = [...byProduct.keys()];
  // що інші пристрої змінили в цих товарах після версії, яку бачив цей пристрій
  const others = await trx("stock_draft_ops").where({ draft_id: d.id, applied: true }).whereIn("product_id", pids)
    .where("ver", ">", base).whereNot("src", src).whereNotNull("after_json").select("product_id", "type", "author");
  for (const [pid, list] of byProduct) {
    const oth = others.filter((r) => r.product_id === pid);
    const othQty = oth.filter((r) => r.type !== "price"), othPrice = oth.filter((r) => r.type === "price" || r.type === "resolve");
    const qtyOps = list.filter((o) => QTY_OPS.has(o.type)), priceOps = list.filter((o) => o.type === "price");
    const applyAll = (arr) => { for (const o of arr) { const p = applyOp(st, o, who); ev(o, { after_json: JSON.stringify(p ? lineOf(st, p) : null) }); } };
    const hold = (arr, extra = {}) => { for (const o of arr) ev(o, { applied: false, ...extra }); };
    if (qtyOps.length) {
      if (!othQty.length) applyAll(qtyOps);
      else {
        const was = await trx("stock_draft_ops").where({ draft_id: d.id, product_id: pid, applied: true }).whereNotNull("after_json")
          .where("ver", "<=", base).orderBy("id", "desc").first("after_json");
        const baseLine = was ? JSON.parse(was.after_json) : null;
        const sim = { ...emptyState(), lines: baseLine ? [clone(baseLine)] : [] };
        for (const o of qtyOps) applyOp(sim, o, who);
        const cur = lineOf(st, pid), bLine = lineOf(sim, pid);
        const baseVal = baseLine ? baseLine.qty : null, aVal = cur ? cur.qty : null, bVal = bLine ? bLine.qty : null;
        const da = aVal === null ? null : fix(num(aVal) - num(baseVal)), db_ = bVal === null ? null : fix(num(bVal) - num(baseVal));
        // розбіжність — лише між тими, хто справді рахував цей товар: кількість стала іншою, ніж була на base.
        // Порожній рядок «0», якого до base не було (відкрили товар і нічого не порахували), — не підрахунок.
        const counted = (v) => (v === null ? baseVal !== null : baseVal === null ? num(v) !== 0 : num(v) !== num(baseVal));
        if (!counted(bVal)) hold(qtyOps);                                       // пачка нічого не змінила — лишається як є
        else if (!counted(aVal)) applyAll(qtyOps);                              // інші пристрої цей товар не рахували — без питань
        else if (aVal === null && bVal === null) hold(qtyOps);                  // обидва прибрали рядок — згода
        else {
          const c = { id: `c${d.id}.${ver}.${pid}`, type: "qty", product: pid, base: baseVal === null ? "0" : baseVal,
            a: { who: uniq(othQty.map((r) => r.author)), value: aVal, delta: da, line: cur ? { ...cur, who: undefined } : null },
            b: { who: [who], value: bVal, delta: db_, line: bLine ? { ...bLine, who: undefined } : null, offline: true },
            same: da !== null && db_ !== null && num(da) === num(db_), at: nowSql() };
          st.conflicts.push(c);
          hold(qtyOps, { product_id: pid });
        }
      }
    }
    if (priceOps.length) {
      const target = lineOf(st, pid);
      if (!target) hold(priceOps);
      else if (!othPrice.length) applyAll(priceOps);
      else {
        const sim = { ...emptyState(), lines: [clone(target)] };
        for (const o of priceOps) applyOp(sim, o, who);
        const a = prices(target), b = prices(lineOf(sim, pid));
        if (samePrices(a, b)) hold(priceOps);
        else {
          st.conflicts.push({ id: `p${d.id}.${ver}.${pid}`, type: "price", product: pid, a: { who: uniq(othPrice.map((r) => r.author)), value: a },
            b: { who: [who], value: b, offline: true }, at: nowSql() });
          hold(priceOps);
        }
      }
    }
  }
}

async function lockDraft(trx, store, uid) {
  const q = trx("stock_drafts").where({ uid, store_id: store.id });
  return isMysql ? q.forUpdate().first() : q.first();
}

// Дії з одного пристрою: {kind, head, base, src, ops}. offline — пачка, зроблена без зв'язку (злиття з розбіжностями).
// Повертає {draft} (рядок stock_drafts) або {error}. moved — дії стали документом-продовженням (той уже закрито)
export async function ingest(store, user, uid, body, { offline = false } = {}) {
  uid = String(uid || "").slice(0, 40);
  if (!uid) return { error: t("err.bad_request") };
  const src = String(body.src || "").slice(0, 40), base = Math.max(0, Math.floor(Number(body.base) || 0)), who = nameOf(user);
  let ops = (Array.isArray(body.ops) ? body.ops.slice(0, MAX_OPS) : []).map(cleanOp).filter(Boolean);
  const pids = [...new Set(ops.filter((o) => o.id).map((o) => o.id))];
  if (pids.length) {
    const okIds = new Set((await db("products").whereIn("id", pids).where({ network_id: store.network_id, is_recipe: false }).select("id")).map((r) => r.id));
    ops = ops.filter((o) => !o.id || okIds.has(o.id));          // чужий чи видалений тим часом товар — пропускаємо
  }
  let out = null;
  await db.transaction(async (trx) => {
    let d = await lockDraft(trx, store, uid);
    const kind = d ? d.kind : KINDS.includes(body.kind) ? body.kind : null;
    if (!kind) { out = { error: t("err.bad_request") }; return; }
    if (!canKind(store, user, kind)) { out = { error: t("err.forbidden"), status: 403 }; return; }
    const seen = ops.length ? await trx("stock_draft_ops").where({ store_id: store.id }).whereIn("uid", ops.map((o) => o.uid)).select("uid", "draft_id") : [];
    const seenSet = new Set(seen.map((r) => r.uid));
    const fresh = ops.filter((o) => !seenSet.has(o.uid));
    if (!fresh.length) {
      // повтор (відповідь не дійшла) — дії вже тут або в документі-продовженні
      const elsewhere = seen.find((r) => !d || r.draft_id !== d.id);
      if (elsewhere) { d = await trx("stock_drafts").where({ id: elsewhere.draft_id }).first(); out = { draft: d, moved: true }; return; }
      out = { draft: d || null };
      return;
    }
    const now = nowSql();
    let moved = false;
    if (!d) {
      const head = { wh: String(store.primaryWarehouse?.id || ""), ...cleanHead(body.head || {}) };
      const id = await insert(trx, "stock_drafts", { uid, network_id: store.network_id, store_id: store.id, kind, status: "open", version: 0,
        state_json: JSON.stringify(emptyState(head)), user_id: user.id, author: who, created_at: now, updated_at: now });
      d = await trx("stock_drafts").where({ id }).first();
    } else if (d.status !== "open") {
      const content = fresh.filter((o) => o.type !== "head" && o.type !== "resolve");
      if (!content.length) { out = { draft: d }; return; }
      const old = JSON.parse(d.state_json);
      const doc = d.doc_id ? await trx("stock_documents").where({ id: d.doc_id }).first("number") : null;
      const st0 = emptyState(old.head);
      st0.note = { after: d.status, by: d.closed_by, number: doc?.number || null, offline: !!offline, who };
      const id = await insert(trx, "stock_drafts", { uid: crypto.randomUUID(), network_id: store.network_id, store_id: store.id, kind, status: "open", version: 0,
        state_json: JSON.stringify(st0), user_id: user.id, author: who, created_at: now, updated_at: now });
      d = await trx("stock_drafts").where({ id }).first();
      moved = true;
    }
    const st = JSON.parse(d.state_json), ver = d.version + 1, rows = [];
    const ev = (o, extra = {}) => rows.push({ store_id: store.id, draft_id: d.id, uid: o.uid, src, user_id: user.id, author: who, type: o.type,
      product_id: o.id || null, data_json: JSON.stringify(o), base, ver, offline: !!offline, applied: true, after_json: null, created_at: now, ...extra });
    if (offline && !moved) await mergeOffline(trx, d, st, fresh, { src, base, who, ver, ev });
    else {
      for (const o of fresh) {
        if (o.type === "resolve") { const pid = resolve(st, o, who); ev(o, pid ? { product_id: pid, after_json: JSON.stringify(lineOf(st, pid)) } : { applied: false }); continue; }
        const pid = applyOp(st, o, who);
        ev(o, pid ? { after_json: JSON.stringify(lineOf(st, pid)) } : {});
      }
    }
    for (let i = 0; i < rows.length; i += 50) await trx("stock_draft_ops").insert(rows.slice(i, i + 50));
    await trx("stock_drafts").where({ id: d.id }).update({ version: ver, state_json: JSON.stringify(st), updated_at: now });
    d = { ...d, version: ver, state_json: JSON.stringify(st), updated_at: now };
    out = { draft: d, moved };
  });
  if (out.draft && !out.error) changes.bump(busKey(store.id));
  return out;
}

// Провести: стан документа → звичайний документ «Запасів» (postStockDoc). version — версія, яку людина бачила:
// документ тим часом змінили — не проводимо, показуємо свіжий. Двоє натиснули одночасно — проведе один.
// rest (інвентаризація): "zero" — непораховані товари охоплення, що є на складі, вважати нулем; інакше — лишити як є
export async function postDraft(store, user, uid, { version = null, offline = false, rest = "" } = {}) {
  const d = await db("stock_drafts").where({ uid: String(uid || ""), store_id: store.id }).first();
  if (!d) return { error: t("sd.err_missing") };
  if (!canKind(store, user, d.kind)) return { error: t("err.forbidden"), status: 403 };
  if (d.status === "posted") return { error: t("sd.err_posted", { who: d.closed_by || "—" }), draft: d };
  if (d.status !== "open") return { error: t("sd.err_closed"), draft: d };
  const st = JSON.parse(d.state_json);
  if (st.conflicts.length) return { error: t("sd.err_conflicts"), draft: d };
  if (version !== null && version !== undefined && Number(version) !== d.version) return { error: t("sd.err_changed"), changed: true, draft: d };
  const zero = d.kind === "inventory" && rest === "zero" ? await restWithStock(store, st) : [];
  if (st.lines.length + zero.length > MAX_LINES) return { error: t("sd.err_too_many", { n: MAX_LINES }), draft: d };
  const claimed = await db("stock_drafts").where({ id: d.id, status: "open", version: d.version }).update({ status: "posting" });
  if (!claimed) return { error: t("sd.err_changed"), changed: true, draft: await db("stock_drafts").where({ id: d.id }).first() };
  const h = st.head;
  const body = { kind: d.kind, warehouse_id: h.wh, to_warehouse_id: h.to || null, request: h.req === "1", supplier_id: h.supplier || null, comment: h.comment, date: h.date || undefined, time: h.date ? h.time || undefined : undefined,
    lines: [...st.lines.map((l) => ({ id: l.id, qty: l.qty, buy_price: l.buy, buy_currency: l.buyCur, sale_price: l.sale, sale_currency: l.saleCur })),
      ...zero.map((id) => ({ id, qty: "0" }))] };
  let r;
  try { r = await postStockDoc(store, user, body, { offline }); }
  catch (e) { await db("stock_drafts").where({ id: d.id }).update({ status: "open" }); throw e; }
  if (r.error || r.errors) {
    await db("stock_drafts").where({ id: d.id }).update({ status: "open" });
    return { ...r, draft: d };
  }
  await db("stock_drafts").where({ id: d.id }).update({ status: "posted", doc_id: r.id, closed_by: nameOf(user), version: d.version + 1, updated_at: nowSql() });
  changes.bump(busKey(store.id));
  return { ...r, draft: await db("stock_drafts").where({ id: d.id }).first() };
}

// Видалити незавершений документ. Без зв'язку (offline, base): якщо тим часом у ньому працювали інші — не видаляємо
export async function dropDraft(store, user, uid, { base = 0, src = "", offline = false } = {}) {
  const d = await db("stock_drafts").where({ uid: String(uid || ""), store_id: store.id }).first();
  if (!d) return { draft: null };
  if (!canKind(store, user, d.kind)) return { error: t("err.forbidden"), status: 403 };
  if (d.status !== "open") return { draft: d };
  if (offline && await db("stock_draft_ops").where({ draft_id: d.id }).where("ver", ">", Number(base) || 0).whereNot("src", String(src || "")).first("id")) {
    return { kept: true, error: t("sd.err_drop_kept"), draft: d };
  }
  const n = await db("stock_drafts").where({ id: d.id, status: "open" }).update({ status: "dropped", closed_by: nameOf(user), version: d.version + 1, updated_at: nowSql() });
  if (n) {
    const st = JSON.parse(d.state_json);
    await activity.log(db, store.id, user, "stock.draft_drop", { kind: t("doc.tab_" + d.kind), count: st.lines.length, author: d.author });
    changes.bump(busKey(store.id));
  }
  return { draft: await db("stock_drafts").where({ id: d.id }).first() };
}

// Документ для сайту: стан, хто почав і хто працює, дані товарів рядків (залишок складу документа, ціни картки)
export async function draftJson(store, user, d) {
  if (!d) return null;
  const st = JSON.parse(d.state_json);
  const wh = store.warehouse(Number(st.head.wh) || null);
  const ids = uniq([...st.lines.map((l) => l.id), ...st.conflicts.map((c) => c.product)]);
  const items = ids.length && wh ? await findItems(store, user, ids, wh) : [];
  const doc = d.doc_id ? await db("stock_documents").where({ id: d.doc_id }).first("number") : null;
  // останні додавання — щоб інші бачили «Ковальчук О. додала Цукор +3»
  const recent = (await db("stock_draft_ops").where({ draft_id: d.id, applied: true }).whereIn("type", ["add", "set"]).orderBy("id", "desc").limit(5)
    .select("id", "src", "author", "type", "product_id", "data_json")).map((r) => { const o = JSON.parse(r.data_json); return { id: r.id, src: r.src, who: r.author, type: r.type, product: r.product_id, d: o.d ?? null, qty: o.qty ?? null }; });
  return { recent, uid: d.uid, kind: d.kind, status: d.status === "posting" ? "open" : d.status, version: d.version, author: d.author,
    started: kyiv(d.created_at), at: parseSql(d.updated_at)?.toISOString() || null, people: uniq([d.author, ...st.lines.flatMap((l) => l.who || [])]),
    state: st, items: Object.fromEntries(items.map((p) => [p.id, p])), positions: st.lines.length,
    total_qty: fix(st.lines.reduce((a, l) => a + num(l.qty), 0)), conflicts: st.conflicts.length, closed_by: d.closed_by, number: doc?.number || null };
}

// ---------- маршрути ----------
// Незавершені документи (усі види, які людині дозволено; kind — лише один вид)
get("/stock/drafts", async (req, res) => {
  const user = requireUser(req);
  const store = await getStore(req, { perm: "stock_docs" });
  const kinds = KINDS.filter((k) => canKind(store, user, k) && (!req.query.kind || req.query.kind === k));
  const rows = kinds.length ? await db("stock_drafts").where({ store_id: store.id }).whereIn("status", ["open", "posting"]).whereIn("kind", kinds).orderBy("updated_at", "desc").limit(100) : [];
  const drafts = await Promise.all(rows.map((d) => draftJson(store, user, d)));   // лише читання, без транзакції — разом
  res.json({ ok: true, drafts, version: changes.version(busKey(store.id)) });
});

// «Довгий» запит: відповідь одразу після будь-якої зміни незавершених документів магазину
get("/stock/drafts-changes", async (req, res) => {
  requireUser(req);
  const store = await getStore(req, { perm: "stock_docs" });
  const since = String(req.query.since || "");
  let closed = false;
  req.on("close", () => { closed = true; });
  const v = since ? await changes.waitChange(busKey(store.id), since, changes.LONG_POLL_MS) : changes.version(busKey(store.id));
  if (!closed) res.json({ ok: true, version: v });
});

get("/stock/drafts/:uid", async (req, res) => {
  const user = requireUser(req);
  const store = await getStore(req, { perm: "stock_docs" });
  const d = await db("stock_drafts").where({ uid: String(req.params.uid), store_id: store.id }).first();
  if (!d) return res.status(404).json({ ok: false, missing: true });
  if (!canKind(store, user, d.kind)) fail(403, t("err.forbidden"));
  res.json({ ok: true, draft: await draftJson(store, user, d) });
});

post("stores.stock_draft", "/stock/drafts/:uid/ops", async (req, res) => {
  const user = requireUser(req);
  const store = await getStore(req, { perm: "stock_docs" });
  const body = req.body || {};
  const r = await ingest(store, user, req.params.uid, body, { offline: !!body.offline });
  if (r.error) return res.status(r.status || 400).json({ ok: false, error: r.error });
  res.json({ ok: true, moved: !!r.moved, draft: await draftJson(store, user, r.draft) });
});

post("stores.stock_doc", "/stock/drafts/:uid/post", async (req, res) => {
  const user = requireUser(req);
  const store = await getStore(req, { perm: "stock_docs" });
  const r = await postDraft(store, user, req.params.uid, { version: req.body?.version, rest: req.body?.rest === "zero" ? "zero" : "" });
  const draft = r.draft ? await draftJson(store, user, r.draft) : null;
  if (r.errors) return res.status(400).json({ ok: false, errors: r.errors, draft });
  if (r.error) return res.status(r.status || 400).json({ ok: false, error: r.error, changed: !!r.changed, draft, ...(r.line !== undefined ? { line: r.line } : {}) });
  res.json({ ok: true, id: r.id, number: r.number, message: r.message, draft });
});

// Інвентаризація: що ще не пораховано (порціями по 50) і скільки всього в охопленні
get("/stock/drafts/:uid/uncounted", async (req, res) => {
  const user = requireUser(req);
  const store = await getStore(req, { perm: "stock_docs" });
  const d = await db("stock_drafts").where({ uid: String(req.params.uid), store_id: store.id }).first();
  if (!d) return res.status(404).json({ ok: false, missing: true });
  if (!canKind(store, user, d.kind)) fail(403, t("err.forbidden"));
  const st = JSON.parse(d.state_json);
  const ids = await scopeIds(store, st);
  const have = new Set(st.lines.map((l) => l.id));
  const left = ids.filter((id) => !have.has(id));
  const offset = Math.max(0, Math.floor(Number(req.query.offset) || 0));
  const items = await findItems(store, user, left.slice(offset, offset + 50), store.warehouse(Number(st.head.wh) || null));
  res.json({ ok: true, total: ids.length, counted: ids.length - left.length, left: left.length, items, next: offset + 50 < left.length ? offset + 50 : null });
});

// Невідомий штрихкод під час документа: «це наявний товар» — записати код у картку (поле «Код товару»)
post("stores.product_edit", "/stock/attach-code", async (req, res) => {
  requireUser(req);
  const store = await getStore(req, { perm: "product_edit" });
  const code = String(req.body?.code || "").trim();
  if (!code || code.length > 64 || /[\u0000-\u001f]/.test(code)) return badRequest(res, t("err.bad_request"));
  const p = await db("products").where({ id: Number(req.body?.product_id), network_id: store.network_id }).first();
  if (!p) return badRequest(res, t("err.product_missing"));
  const twin = await db("products").where({ network_id: store.network_id }).where((q) => q.where("sku", code).orWhere("code", code)).whereNot("id", p.id).first("name");
  if (twin) return badRequest(res, t("product.err_code_taken", { code, name: twin.name }));
  if (p.code && p.code !== code && !req.body?.replace) return res.status(409).json({ ok: false, has_code: p.code, error: t("sd.err_has_code", { code: p.code }) });
  await db("products").where({ id: p.id }).update({ code });
  res.json({ ok: true });
});

post("stores.stock_draft", "/stock/drafts/:uid/drop", async (req, res) => {
  const user = requireUser(req);
  const store = await getStore(req, { perm: "stock_docs" });
  const r = await dropDraft(store, user, req.params.uid, {});
  if (r.error) return badRequest(res, r.error);
  res.json({ ok: true, draft: await draftJson(store, user, r.draft) });
});

export default router;
