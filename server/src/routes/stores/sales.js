// Продаж, звіти, повернення і чеки.
import { db, insert, nowSql, bool } from "../../db.js";
import { namedRouter, getStore, requireUser, fail, badRequest } from "../../lib/http.js";
import { t, unitLabel } from "../../lib/i18n.js";
import { D, ZERO, cents, num, formatMoney, sql2, Decimal } from "../../lib/money.js";
import { enc, lookup } from "../../lib/crypto.js";
import { kyiv, kyivToday, addDays } from "../../lib/time.js";
import { normalizePhone, formatPhone } from "../../../../shared/phones.js";
import { loadProducts, isService, qtyFor, priceUah, promoPrice, recipeNeeds, takeStock, addQty, nextNumber } from "../../lib/model.js";
import { customerFromRow, splitName, encName } from "../../lib/customers.js";
import { receiptFromRow, loadReceipt, findByNumber, returnsOf, returnedQty } from "../../lib/receipts.js";
import { normStamp, validStamp, stampsInUse, isAlcohol, needsStamps, alcoholAllowed } from "../../lib/excise.js";
import { checkLabels } from "../../lib/scale.js";
import * as bonuses from "../../lib/bonus.js";
import * as activity from "../../lib/activity.js";
import { checkToken } from "./workstations.js";
import { receiptHtml } from "../../views/docs.js";
import { receiptTemplate } from "./print.js";
import { Prro, PrroError } from "../../services/prro/service.js";
import { WHOLE_UNITS } from "../../../../shared/data.js";
import { vatCode } from "../../../../shared/vat.js";
import { discountPolicy, minUnitPrice } from "../../lib/discount.js";

const { router, get, post } = namedRouter();
const sellError = (res, key, params, extra = {}) => res.status(400).json({ ok: false, error: t(key, params), ...extra });
const dec2 = (v) => { const d = D(String(v ?? "").trim()); return d.isNaN() ? null : cents(d); };
const clip = (o, k, n) => String(o?.[k] ?? "").trim().slice(0, n) || null;
const avail = (n, unit) => `${num(n)} ${unitLabel(unit)}`;
const receiptUrl = (store, id) => `/api/stores/${store.id}/receipts/${id}`;
const uaDate = (iso) => iso.split("-").reverse().join(".");
// марки, уже повернені за рядком idx чека продажу
const returnedStamps = (returns, idx) => new Set(returns.flatMap((r) => r.items.filter((x) => x.sale_idx === idx).flatMap((x) => x.excise || [])));

// Оплата на терміналі: сума транзакції має збігатися з сумою до сплати карткою
function checkCardTx(cardTx, expected) {
  if (!cardTx) return;
  const amount = dec2(cardTx.amount);
  if (amount === null) fail(400, t("err.bad_request"));
  if (!amount.eq(expected)) fail(400, t("ws.amount_mismatch", { paid: formatMoney(amount), due: formatMoney(expected) }));
}
// каса (комп'ютер з програмою) і дані транзакції терміналу — у рядок чека
function tillFields(ws, cardTx) {
  const f = {};
  if (ws) Object.assign(f, { workstation_id: ws.id, workstation_name: ws.name });
  if (cardTx) Object.assign(f, { card_rrn: clip(cardTx, "rrn", 32), card_auth: clip(cardTx, "auth", 16), card_pan: clip(cardTx, "pan", 24),
    card_tid: clip(cardTx, "tid", 16), card_bank: clip(cardTx, "bank", 40) });
  return f;
}

// Реєструє чек у податковій. Повертає текст попередження або null.
async function fiscalize(prro, receiptId, number, user) {
  if (!prro) return null;
  try { await prro.fiscalize(receiptId, user.short_name); }
  catch (e) {
    if (e instanceof PrroError) return t("prro.not_fiscalized", { number, error: e.message });
    throw e;
  }
  return null;
}
// Номер чека для повідомлень: після реєстрації — фіскальний номер ДПС, інакше — номер у EBox
const shownNumber = async (id) => receiptFromRow(await db("receipts").where({ id }).first()).shown_number;

// Продаж з кошика. {items:[{id, qty, price?, excise?:[марки]}], payment: cash|card|mixed, cash_given?, cash_part?, phone?, customer_name?,
//   bonus_spend?, fiscal?, dry_run?, workstation:{id, token}?, card_tx:{amount, rrn, auth, pan, tid, bank}?}
// Ціни й залишки — з БД, клієнту не довіряємо.
post("stores.sell", "/sell", async (req, res) => {
  const user = requireUser(req);
  const store = await getStore(req, { perm: "sell" });
  const data = req.body || {};
  const payment = data.payment;
  if (!["cash", "card", "mixed"].includes(payment)) return sellError(res, "err.payment_method");
  let prro = null;
  const ps = await db("prro_settings").where({ store_id: store.id }).first();
  if (ps && ps.mode !== "off") {
    prro = await Prro.load(store, user);
    try { await prro.checkCanSell(); } catch (e) { if (e instanceof PrroError) return badRequest(res, e.message); throw e; }
    // «Фіскалізувати чек» вимкнути може лише той, кому власник це дозволив
    if (data.fiscal === false && store.can(user, "fiscal_choice")) prro = null;
  }

  const wanted = new Map(), custom = new Map(), stamps = new Map(), labels = new Map();
  try {
    for (const it of data.items || []) {
      const pid = Number(it.id), qty = D(String(it.qty));
      if (!Number.isInteger(pid) || qty.isNaN()) throw new Error();
      wanted.set(pid, (wanted.get(pid) || ZERO).plus(qty));
      if (Array.isArray(it.excise)) stamps.set(pid, [...(stamps.get(pid) || []), ...it.excise.map(normStamp)]);
      // вагова етикетка: окремий рядок кошика, у чеку — разом з іншими етикетками того самого товару
      if (it.label !== undefined && it.label !== null && it.label !== "") labels.set(pid, [...(labels.get(pid) || []), String(it.label).slice(0, 32)]);
      if (it.price !== undefined && it.price !== null && it.price !== "") {
        const p = dec2(it.price);
        if (p === null) throw new Error();
        custom.set(pid, p);
      }
    }
  } catch { return sellError(res, "err.bad_request"); }
  if ([...custom.values()].some((v) => v.lt(0))) return sellError(res, "err.not_negative");
  if (!wanted.size) return sellError(res, "err.cart_empty");

  const products = new Map((await loadProducts(db, [...wanted.keys()])).filter((p) => p.network_id === store.network_id).map((p) => [p.id, p]));
  const lines = [], bonusLines = [];
  let total = ZERO;
  // межі ручної знижки цієї людини (налаштування «Знижки» й права учасника); null — без меж
  const policy = custom.size ? await discountPolicy(store, user) : null;
  let manual = ZERO;
  for (const [pid, qty] of wanted) {
    const p = products.get(pid);
    if (!p) return sellError(res, "err.product_missing");
    if (qty.lte(0)) return sellError(res, "err.bad_request");
    if (WHOLE_UNITS.has(p.unit) && !qty.isInteger()) return sellError(res, "err.whole_number");
    if (isService(p)) { /* послуга — без складу */ } else if (!p.is_recipe) {
      const stock = qtyFor(p, store);
      if (qty.gt(stock)) return sellError(res, "err.not_enough", { name: p.name, available: avail(stock, p.unit) });
    } else if (!p.recipe_items.length) return sellError(res, "recipe.err_empty_sale", { name: p.name });
    const catalog = priceUah(p, store);
    const promo = promoPrice(p, store);
    const allowed = promo ?? catalog;
    const price = custom.get(pid) ?? allowed;
    if (price.gt(catalog)) return sellError(res, "err.price_above", { name: p.name });
    // акційна ціна — без особливого права; нижче за неї (ручна знижка) — лише з правом «Знижки»
    if (price.lt(allowed) && !store.can(user, "sell_discount")) return sellError(res, "err.forbidden");
    if (price.lt(allowed) && policy) {
      const m = minUnitPrice(policy, p, store);
      if (m && price.lt(m.min)) return sellError(res, m.why === "none" ? "disc.err_none" : "disc.err_min", { name: p.name, min: formatMoney(m.min) });
      manual = manual.plus(allowed.minus(price).times(qty));
    }
    // алкоголь — лише в дозволені години (налаштування магазину → «Податки»)
    if (isAlcohol(p.uktzed) && !alcoholAllowed(store, kyiv(new Date(), "%H:%M"))) {
      return sellError(res, "excise.err_alc_hours", { from: store.alc_from, to: store.alc_to });
    }
    const sum = cents(price.times(qty));
    total = total.plus(sum);
    const row = { product_id: p.id, number: p.number, sku: p.sku, name: p.name, qty: qty.toString(), unit: p.unit, price: price.toFixed(2), sum: sum.toFixed(2) };
    if (price.lt(catalog)) {
      row.original_price = catalog.toFixed(2);
      row.discount = cents(catalog.minus(price).times(qty)).toFixed(2);
    }
    if (p.is_recipe) row.recipe = recipeNeeds(p, 1).map(([c, n]) => ({ product_id: c.id, qty: num(n) }));
    if (p.uktzed) {
      row.uktzed = p.uktzed;
      // роздрібний акцизний податок — окремим рядком у чеку (якщо магазин його платник)
      if (bool(store.retail_excise)) row.rexcise = 1;
    }
    // платник ПДВ: ставка рядка (своя в товару або магазину) — запам'ятовується в чеку, повернення йде за нею ж
    if (bool(store.vat_payer)) row.vat = vatCode(p.vat, store.vat_rate);
    if (labels.has(pid)) row.labels = labels.get(pid);
    if (p.excise && needsStamps(p.uktzed)) {
      // алкоголь і тютюн: марка на кожну одиницю — ні більше, ні менше, без повторів
      const list = stamps.get(pid) || [];
      if (list.some((s) => !validStamp(s))) return sellError(res, "excise.err_stamp", { name: p.name });
      if (list.length !== qty.toNumber()) return sellError(res, "excise.err_count", { name: p.name, qty: num(qty), have: list.length });
      row.excise = list;
    }
    lines.push(row);
    bonusLines.push({ product: p, sum, qty });
  }
  if (policy && policy.check !== null && cents(manual).gt(D(policy.check))) return sellError(res, "disc.err_check", { max: formatMoney(D(policy.check)) });

  // Вагові етикетки: кожна — один раз, код ваг — того самого товару
  const labelErr = checkLabels(store, [...labels].flatMap(([pid, list]) => list.map((label) => ({ product: products.get(pid), label }))));
  if (labelErr) return badRequest(res, labelErr);

  // Акцизні марки: одна марка — один раз у чеку; продана й не повернута — вдруге не приймається
  const allStamps = lines.flatMap((ln) => ln.excise || []);
  const dup = allStamps.find((s, i) => allStamps.indexOf(s) !== i);
  if (dup) return sellError(res, "excise.err_dup", { stamp: dup });
  const used = await stampsInUse(store, allStamps);
  if (used.size) { const [s, n] = [...used][0]; return sellError(res, "excise.err_sold", { stamp: s, number: n }); }

  // Вироби: чи вистачає інгредієнтів (разом з тими самими товарами, проданими окремо в цьому чеку)
  const need = new Map(), usedIn = new Map();
  for (const [pid, qty] of wanted) {
    const p = products.get(pid);
    for (const [comp, n] of p.is_recipe ? recipeNeeds(p, qty) : [[p, qty]]) {
      if (isService(comp)) continue;          // послуга — без складу
      need.set(comp.id, [comp, (need.get(comp.id)?.[1] || ZERO).plus(n)]);
      if (p.is_recipe && !usedIn.has(comp.id)) usedIn.set(comp.id, p.name);
    }
  }
  for (const [cid, [comp, n]] of need) {
    if (!usedIn.has(cid)) continue;
    const stock = qtyFor(comp, store);
    if (n.gt(stock)) return sellError(res, "recipe.err_not_enough", { name: comp.name, item: usedIn.get(cid), available: avail(stock, comp.unit) });
  }

  // --- покупець і бонуси ---
  const network = store.network;
  const phone = normalizePhone(data.phone);
  if (data.phone && !phone) return sellError(res, "err.phone");
  let customer = phone ? customerFromRow(await db("customers").where({ network_id: network.id, phone: lookup(phone) }).first()) : null;
  const custName = String(data.customer_name || "").trim();

  let spend = ZERO;
  if (phone && ![undefined, null, "", 0, "0"].includes(data.bonus_spend)) {
    if (!store.can(user, "bonus_spend")) return sellError(res, "err.forbidden");
    spend = dec2(data.bonus_spend);
    if (spend === null) return sellError(res, "err.bad_request");
    if (spend.lt(0)) return sellError(res, "err.not_negative");
    if (spend.gt(D(customer?.bonus_balance))) return sellError(res, "bonus.not_enough");
    if (spend.gt(total)) return sellError(res, "bonus.above_total");
  }
  const earned = phone ? bonuses.compute(network, bonusLines, total) : ZERO;
  const due = total.minus(spend);

  let cashGiven = null, change = null, cashPart = null;
  if (payment === "mixed") {
    cashPart = dec2(data.cash_part);
    if (cashPart === null || !(cashPart.gt(0) && cashPart.lt(due))) return sellError(res, "cart.mixed_err");
  }
  if (payment === "cash" && data.cash_given !== undefined && data.cash_given !== null && data.cash_given !== "") {
    cashGiven = dec2(data.cash_given);
    if (cashGiven === null) return sellError(res, "err.bad_request");
    if (cashGiven.lt(due)) return sellError(res, "err.cash_short");
    change = cashGiven.minus(due);
  }
  const cardAmount = payment === "card" ? due : payment === "mixed" ? due.minus(cashPart) : ZERO;
  // усе перевірено — тепер каса може провести суму на терміналі
  if (data.dry_run) return res.json({ ok: true, due: due.toFixed(2), card_amount: cardAmount.toFixed(2) });

  const wsData = data.workstation || null;
  const ws = wsData ? await checkToken(store, wsData.id, wsData.token) : null;
  const cardTx = data.card_tx || null;
  if (cardTx && !["card", "mixed"].includes(payment)) return sellError(res, "err.bad_request");
  checkCardTx(cardTx, cardAmount);

  let receiptId, number;
  await db.transaction(async (trx) => {
    if (phone && !customer) {
      const n = splitName(custName);
      const id = await insert(trx, "customers", { network_id: network.id, phone: lookup(phone), ...encName(n), note: enc(""), bonus_balance: "0", created_at: nowSql() });
      customer = customerFromRow(await trx("customers").where({ id }).first());
      await activity.log(trx, store.id, user, "customer.add", { phone: formatPhone(phone), name: customer.full_name || "—" });
    } else if (customer && !customer.full_name && custName) {
      await trx("customers").where({ id: customer.id }).update(encName(splitName(custName)));
      customer = customerFromRow(await trx("customers").where({ id: customer.id }).first());
    }
    for (const [comp, n] of need.values()) await takeStock(trx, comp, store, n);
    number = await nextNumber(trx, "receipts", { store_id: store.id });
    const row = {
      store_id: store.id, number, user_id: user.id, fiscal_status: prro ? "pending" : "none", cashier: user.short_name,
      payment, total: sql2(total), cash_given: cashGiven && sql2(cashGiven), change: change && sql2(change), cash_part: cashPart && sql2(cashPart),
      bonus_earned: sql2(earned), bonus_spent: sql2(spend), items_json: JSON.stringify(lines), kind: "sale", created_at: nowSql(),
      ...tillFields(ws, cardTx),
    };
    if (customer) Object.assign(row, { customer_id: customer.id, customer_phone: lookup(customer.phone), customer_name: enc(customer.short_name) });
    receiptId = await insert(trx, "receipts", row);
    if (customer) {
      await bonuses.applyChange(trx, customer, spend.neg(), "spend", store.id, receiptId);
      await bonuses.applyChange(trx, customer, earned, "earn", store.id, receiptId);
      await trx("receipts").where({ id: receiptId }).update({ bonus_balance_after: sql2(customer.bonus_balance) });
      if (!earned.isZero() || !spend.isZero()) {
        await activity.log(trx, store.id, user, "bonus.receipt", { number, name: customer.short_name || "—", earned: activity.money(earned), spent: activity.money(spend) });
      }
    }
    await activity.log(trx, store.id, user, "sale", { number, total: activity.money(total), payment });
  });

  // Продаж уже збережено. Тепер — реєстрація в податковій; не вийде — чек лишиться «нефіскалізованим».
  const warning = await fiscalize(prro, receiptId, number, user);
  const shown = await shownNumber(receiptId);
  let message = t("flash.sold", { number: shown, total: formatMoney(total) });
  if (change && !change.isZero()) message += " · " + t("cart.change", { value: formatMoney(change) });
  if (!earned.isZero()) message += " · " + t("bonus.earned_flash", { value: formatMoney(earned) });
  res.json({ ok: true, number: shown, receipt_id: receiptId, receipt_url: receiptUrl(store, receiptId), message, warning });
});

// ---------- Звіт по чеках ----------
const PERIODS = ["today", "week", "month", "all"];
const isoOk = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s || "") && !Number.isNaN(Date.parse(s));

get("/reports", async (req, res) => {
  const user = requireUser(req);
  const store = await getStore(req, { anyOf: ["reports", "returns"] });
  const today = kyivToday();
  const q = String(req.query.q || "").trim();
  let period = String(req.query.period || "today");
  let from = null, to = null;
  if (period === "custom") {
    if (isoOk(req.query.from) && (!req.query.to || isoOk(req.query.to))) {
      from = req.query.from; to = req.query.to || from;
      if (from > to) [from, to] = [to, from];
    } else period = "today";
  }
  if (!PERIODS.includes(period) && period !== "custom") period = "today";
  if (period !== "custom") {
    to = today;
    from = { today, week: addDays(today, -6), month: addDays(today, -29), all: null }[period];
  }
  const canReports = store.can(user, "reports");
  let receipts = [];
  if (canReports) {
    let query = db("receipts").where({ store_id: store.id });
    // пошук за номером: фіскальний номер ДПС або (для чеків без нього) номер у EBox
    if (q) {
      const rc = await findByNumber(store.id, q);
      query = rc ? query.where({ id: rc.id }) : query.whereRaw("1=0");
    }
    else {
      // межі доби за Києвом → UTC з запасом, точна перевірка — нижче
      if (from) query = query.where("created_at", ">=", addDays(from, -1));
      query = query.where("created_at", "<", addDays(to, 2));
    }
    receipts = (await query.orderBy("id")).map(receiptFromRow);
    if (!q) receipts = receipts.filter((r) => (!from || r.date >= from) && r.date <= to);
  }
  const sales = receipts.filter((r) => !r.is_return), rets = receipts.filter((r) => r.is_return);
  const sum = (list, f) => list.reduce((a, r) => a.plus(f(r)), ZERO);
  const gross = sum(sales, (r) => D(r.total));
  const summary = {
    count: sales.length,
    revenue: gross.minus(sum(rets, (r) => D(r.total))),
    cash: sum(sales, (r) => r.cash_amount).minus(sum(rets, (r) => r.cash_amount)),
    card: sum(sales, (r) => r.card_amount).minus(sum(rets, (r) => r.card_amount)),
    bonus_spent: sum(sales, (r) => D(r.bonus_spent)).minus(sum(rets, (r) => D(r.bonus_spent))),
    bonus_earned: sum(sales, (r) => D(r.bonus_earned)).minus(sum(rets, (r) => D(r.bonus_earned))),
    discount: sum(sales, (r) => r.items.reduce((a, it) => a.plus(D(it.discount || 0)), ZERO)),
    returns: sum(rets, (r) => D(r.total)), returns_count: rets.length,
    avg: sales.length ? gross.div(sales.length) : ZERO,
  };
  // Службові документи ПРРО (відкриття зміни, Z-звіт, внесення / видача) — у тій самій історії
  let docs = [];
  if (canReports && !q) {
    let dq = db("fiscal_docs").where({ store_id: store.id, status: "done" }).whereIn("kind", ["open", "z", "cash_in", "cash_out"]);
    if (from) dq = dq.where("created_at", ">=", addDays(from, -1));
    docs = (await dq.where("created_at", "<", addDays(to, 2)).orderBy("id"))
      .filter((d) => { const day = kyiv(d.created_at, "%Y-%m-%d"); return (!from || day >= from) && day <= to; });
  }
  const shifts = new Map();
  for (const d of docs.filter((x) => x.kind === "z" && x.shift_id)) {
    if (!shifts.has(d.shift_id)) shifts.set(d.shift_id, await db("prro_shifts").where({ id: d.shift_id }).first());
  }
  const parents = new Map();
  const pids = [...new Set(rets.map((r) => r.parent_id).filter(Boolean))];
  if (pids.length) for (const p of await db("receipts").whereIn("id", pids)) parents.set(p.id, receiptFromRow(p).shown_number);
  const zTotal = (d) => {
    const sh = shifts.get(d.shift_id);
    if (!sh?.totals_json) return null;
    const tt = JSON.parse(sh.totals_json);
    return D(String(tt.Real?.Sum || 0)).minus(D(String(tt.Ret?.Sum || 0)));
  };
  const rows = [
    ...receipts.map((rc) => ({ type: "receipt", at: rc.created_at, id: rc.id, number: rc.shown_number, fiscal: rc.fiscal, is_return: rc.is_return, testing: rc.fiscal_testing,
      parent: rc.is_return ? parents.get(rc.parent_id) ?? "—" : null, time: rc.local, cashier: rc.cashier || "—", payment: rc.payment,
      cash: formatMoney(rc.cash_amount), card: formatMoney(rc.card_amount), items: rc.items.length,
      discount: (() => { const d = rc.items.reduce((a, it) => a + Number(it.discount || 0), 0); return d ? formatMoney(d) : null; })(),
      total: formatMoney(rc.total), url: receiptUrl(store, rc.id) })),
    ...docs.map((d) => {
      const z = d.kind === "z" ? zTotal(d) : null;
      return { type: "doc", at: d.created_at, id: d.id, kind: d.kind, testing: !!d.testing, fn: d.fiscal_num || "—", time: kyiv(d.created_at),
        cashier: d.user_name || "—", amount: z !== null ? formatMoney(z) : (d.amount !== null && d.kind !== "open" ? (d.kind === "cash_out" ? "−" : "") + formatMoney(d.amount) : null),
        z: z !== null, url: `/api/stores/${store.id}/prro/docs/${d.id}/receipt` };
    }),
  ].sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
  const money = Object.fromEntries(Object.entries(summary).map(([k, v]) => [k, typeof v === "number" ? v : formatMoney(v)]));
  res.json({ ok: true, period, q, today, from, to, summary: money, rows, can_reports: canReports, can_returns: store.can(user, "returns") });
});

// ---------- Повернення ----------
get("/returns/lookup", async (req, res) => {
  const store = await getStore(req, { perm: "returns" });
  const n = String(req.query.number || "").trim();
  // номер з чека: фіскальний номер ДПС («ЧЕК №»); номер EBox — лише для чеків без фіскального номера
  const rc = await findByNumber(store.id, n);
  if (!rc) return sellError(res, "ret.not_found", { number: n });
  if (rc.is_return) return sellError(res, "ret.is_return", { number: rc.shown_number });
  res.json(await returnLookup(rc));
});
// Чек для вікна «Повернення»: рядки, скільки ще можна повернути, строк. Також для каси без зв'язку (offline.js — чеки за 15 днів)
export async function returnLookup(rc) {
  const rets = await returnsOf(rc.id);
  const done = returnedQty(rets);
  const lines = rc.items.map((it, idx) => {
    const sold = D(it.qty);
    const back = returnedStamps(rets, idx);
    return { idx, name: it.name, sku: it.sku, product_id: it.product_id ?? null, unit: unitLabel(it.unit), whole: WHOLE_UNITS.has(it.unit), price: it.price,
      sold: num(sold), available: num(sold.minus(done.get(idx) || ZERO)),
      excise: it.excise?.length ? it.excise.filter((s) => !back.has(s)) : null };
  });
  // строк минув — чек знайдено й показано, але товари для повернення вибрати не можна (allowed: false)
  return { ok: true, id: rc.id, number: rc.shown_number, allowed: kyivToday() <= rc.return_deadline, date: rc.local,
    deadline: uaDate(rc.return_deadline), payment: t("cart." + rc.payment), payment_code: rc.payment,
    total: formatMoney(rc.total), lines };
}

// Повернення (видатковий чек) — і з вікна «Повернення», і з черги каси без зв'язку (offline.js).
// data: {receipt_id, items:[{idx, qty, excise?}], dry_run?, workstation?, card_tx?} → {error} | {dry} | {ok, number, receipt_id, receipt_url, message, warning}
export async function makeReturn(store, user, data) {
  const sale = Number.isInteger(Number(data.receipt_id)) ? await loadReceipt({ id: Number(data.receipt_id), store_id: store.id }) : null;
  if (!sale || sale.is_return) return { error: t("err.bad_request") };
  if (kyivToday() > sale.return_deadline) return { error: t("ret.expired", { deadline: uaDate(sale.return_deadline) }) };
  // повернення нефіскального продажу — теж нефіскальне
  let prro = null;
  const ps = await db("prro_settings").where({ store_id: store.id }).first();
  if (ps && ps.mode !== "off" && sale.fiscal_status !== "none") {
    prro = await Prro.load(store, user);
    try { await prro.checkCanRefund(sale); } catch (e) { if (e instanceof PrroError) return { error: e.message }; throw e; }
  }
  const returns = await returnsOf(sale.id);
  const done = returnedQty(returns);
  const wanted = new Map();
  try {
    for (const it of data.items || []) {
      const idx = Number(it.idx), qty = D(String(it.qty));
      if (!Number.isInteger(idx) || qty.isNaN()) throw new Error();
      if (qty.gt(0)) wanted.set(idx, (wanted.get(idx) || ZERO).plus(qty));
    }
  } catch { return { error: t("err.bad_request") }; }
  if (!wanted.size) return { error: t("ret.nothing") };

  const lines = [];
  let total = ZERO;
  for (const [idx, qty] of wanted) {
    if (idx < 0 || idx >= sale.items.length) return { error: t("err.bad_request") };
    const src = sale.items[idx];
    const left = D(src.qty).minus(done.get(idx) || ZERO);
    if (WHOLE_UNITS.has(src.unit) && !qty.isInteger()) return { error: t("err.whole_number") };
    if (qty.gt(left)) return { error: t("ret.too_many", { name: src.name, left: num(left) }) };
    const price = D(src.price);                         // повертаємо за ціною продажу (зі знижкою)
    const sum = cents(price.times(qty));
    total = total.plus(sum);
    const ln = { sale_idx: idx, product_id: src.product_id ?? null, sku: src.sku, name: src.name, qty: qty.toString(), unit: src.unit, price: src.price, sum: sum.toFixed(2) };
    if (src.recipe) ln.recipe = src.recipe;
    if (src.uktzed) ln.uktzed = src.uktzed;
    if (src.rexcise) ln.rexcise = 1;
    if (src.vat) ln.vat = src.vat;
    if (src.excise?.length) {
      // марки ще не повернених одиниць цього рядка; касир може вказати, які саме (excise), інакше — по черзі
      const back = returnedStamps(returns, idx);
      const left = src.excise.filter((s) => !back.has(s));
      const asked = (data.items.find((x) => Number(x.idx) === idx)?.excise || []).map(normStamp);
      const pick = asked.length ? asked : left.slice(0, qty.toNumber());
      if (pick.length !== qty.toNumber() || pick.some((s) => !left.includes(s)) || new Set(pick).size !== pick.length) {
        return { error: t("excise.err_return", { name: src.name }) };
      }
      ln.excise = pick;
    }
    lines.push(ln);
  }

  // Бонуси повертаються пропорційно: нараховане сторнуємо, списане повертаємо на рахунок
  let revertEarn = ZERO, revertSpend = ZERO;
  const customer = sale.customer_id ? customerFromRow(await db("customers").where({ id: sale.customer_id }).first()) : null;
  const saleTotal = D(sale.total);
  if (customer && saleTotal.gt(0)) {
    const share = total.div(saleTotal);
    const doneEarn = returns.reduce((a, r) => a.plus(D(r.bonus_earned)), ZERO);
    const doneSpend = returns.reduce((a, r) => a.plus(D(r.bonus_spent)), ZERO);
    revertEarn = Decimal.max(Decimal.min(cents(D(sale.bonus_earned).times(share)), D(sale.bonus_earned).minus(doneEarn)), 0);
    revertSpend = Decimal.max(Decimal.min(cents(D(sale.bonus_spent).times(share)), D(sale.bonus_spent).minus(doneSpend)), 0);
  }
  // Змішана оплата: спершу готівкою (до сплаченого готівкою мінус уже повернене), решта — на картку
  let retPayment = sale.payment, retCashPart = null;
  if (sale.payment === "mixed") {
    const retMoney = total.minus(revertSpend);
    const cashLeft = D(sale.cash_part).minus(returns.reduce((a, r) => a.plus(r.cash_amount), ZERO));
    const cashBack = Decimal.min(Decimal.max(cashLeft, 0), Decimal.max(retMoney, 0));
    if (cashBack.lte(0)) retPayment = "card";
    else if (cashBack.gte(retMoney)) retPayment = "cash";
    else retCashPart = cashBack;
  }
  const retMoneyAll = total.minus(revertSpend);
  const cardBack = retPayment === "card" ? retMoneyAll : retPayment === "mixed" ? retMoneyAll.minus(retCashPart) : ZERO;
  if (data.dry_run) return { dry: { ok: true, card_amount: cardBack.toFixed(2), rrn: sale.card_rrn || "", tid: sale.card_tid || "", auth: sale.card_auth || "" } };
  const wsData = data.workstation || null;
  const ws = wsData ? await checkToken(store, wsData.id, wsData.token) : null;
  const cardTx = data.card_tx || null;
  checkCardTx(cardTx, cardBack);
  let retId, number;
  await db.transaction(async (trx) => {
    // товар належної якості повертається на основний склад; виріб — своїми інгредієнтами
    for (const ln of lines) {
      const parts = ln.recipe ? ln.recipe.map((c) => [c.product_id, D(c.qty).times(D(ln.qty))]) : [[ln.product_id, D(ln.qty)]];
      for (const [pid, n] of parts) {
        if (!pid) continue;
        const p = await trx("products").where({ id: pid, network_id: store.network_id }).first("id");
        if (p) await addQty(trx, p.id, store.primaryWarehouse.id, n);
      }
    }
    number = await nextNumber(trx, "receipts", { store_id: store.id });
    const row = {
      store_id: store.id, number, user_id: user.id, kind: "return", parent_id: sale.id, payment: retPayment,
      cash_part: retCashPart && sql2(retCashPart), total: sql2(total), fiscal_status: prro ? "pending" : "none", cashier: user.short_name,
      bonus_earned: sql2(revertEarn), bonus_spent: sql2(revertSpend), customer_id: sale.customer_id,
      customer_phone: sale.customer_phone ? lookup(sale.customer_phone) : null, customer_name: sale.customer_name ? enc(sale.customer_name) : null,
      items_json: JSON.stringify(lines), created_at: nowSql(), ...tillFields(ws, cardTx),
    };
    retId = await insert(trx, "receipts", row);
    if (customer && (!revertEarn.isZero() || !revertSpend.isZero())) {
      await bonuses.applyChange(trx, customer, revertEarn.neg(), "revert", store.id, retId);
      await bonuses.applyChange(trx, customer, revertSpend, "revert", store.id, retId);
      await trx("receipts").where({ id: retId }).update({ bonus_balance_after: sql2(customer.bonus_balance) });
      await activity.log(trx, store.id, user, "bonus.return", { number, name: customer.short_name || "—", earned: activity.money(revertEarn), spent: activity.money(revertSpend) });
    }
    await activity.log(trx, store.id, user, "return", { number, parent: sale.number, total: activity.money(total) });
  });
  const warning = await fiscalize(prro, retId, number, user);
  const shown = await shownNumber(retId);
  return { ok: true, number: shown, receipt_id: retId, receipt_url: receiptUrl(store, retId),
    message: t("flash.returned", { number: shown, total: formatMoney(total) }), warning };
}
post("stores.return_create", "/returns", async (req, res) => {
  const user = requireUser(req);
  const store = await getStore(req, { perm: "returns" });
  const r = await makeReturn(store, user, req.body || {});
  if (r.error) return res.status(400).json({ ok: false, error: r.error });
  res.json(r.dry || r);
});

// HTML чека (для вікна й друку)
get("/receipts/:receiptId", async (req, res) => {
  const store = await getStore(req, { anyOf: ["sell", "reports", "returns"] });
  const rc = await loadReceipt({ id: Number(req.params.receiptId), store_id: store.id });
  if (!rc) fail(404, t("err.bad_request"));
  const fp = await db("prro_settings").where({ store_id: store.id }).first();
  const parent = rc.parent_id ? await loadReceipt({ id: rc.parent_id }) : null;
  res.json({ ok: true, number: rc.shown_number, html: await receiptHtml(store, rc, fp, parent, await receiptTemplate(store.id)) });
});

export default router;
