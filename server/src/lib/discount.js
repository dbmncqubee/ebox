// Межі ручної знижки на касі (налаштування магазину → «Знижки», права учасника → «Знижка в кошику»).
//
// Ролей немає: межу має кожна людина — «як за замовчуванням» (мережа), «своя» або «без меж». Діє найсуворіше з:
//   • межа людини: % від ціни товару (разом з акцією) і ₴ на один чек (лише ручна частина, без акцій);
//   • категорії мережі «без знижки» / «до N%» — для всіх, крім власника; діють і на підкатегорії;
//   • категорії, на які людині можна давати знижку: усі / крім вибраних / лише вибрані (з підкатегоріями);
//   • «не продавати дешевше закупівлі» (мережа), якщо людині окремо не дозволено;
//   • знижка на товар з акцією — якщо людині не дозволено, нижче акційної ціни не можна.
// Продати за звичайною чи акційною ціною можна завжди. Власник — без меж.
// За замовчуванням усе вимкнено: межі немає — як було до знижок.
import { db } from "../db.js";
import { D, cents, Decimal } from "./money.js";
import { priceUah, promoPrice, recipeCost } from "./model.js";
import { toUah } from "./currency.js";
import { categoryTree, withDescendants } from "../services/categories.js";

const num = (v) => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Math.max(0, Number(v)));
const pct = (v) => { const n = num(v); return n === null ? null : Math.min(100, n); };

// Налаштування мережі: {pct, check, floor, cats: {catId: {mode: "none"|"max", pct}}}
export function netDiscount(network) {
  let j = {};
  try { j = JSON.parse(network?.discount_json || "{}") || {}; } catch { j = {}; }
  const cats = {};
  for (const [id, r] of Object.entries(j.cats || {})) {
    if (!Number(id) || !r) continue;
    if (r.mode === "none") cats[id] = { mode: "none" };
    else if (r.mode === "max" && pct(r.pct) !== null) cats[id] = { mode: "max", pct: pct(r.pct) };
  }
  return { pct: pct(j.pct), check: num(j.check), floor: !!j.floor, cats };
}

// Межа учасника: {mode: default|own|free, pct, check, whole, promo, below, cats: all|except|only, ids}
export function memberDiscount(json) {
  let j = {};
  try { j = typeof json === "string" ? JSON.parse(json || "{}") || {} : json || {}; } catch { j = {}; }
  return {
    mode: ["own", "free"].includes(j.mode) ? j.mode : "default",
    pct: pct(j.pct), check: num(j.check),
    whole: j.whole !== false, promo: j.promo !== false, below: !!j.below,
    cats: ["except", "only"].includes(j.cats) ? j.cats : "all",
    ids: Array.isArray(j.ids) ? [...new Set(j.ids.map(Number).filter((x) => Number.isInteger(x) && x > 0))] : [],
  };
}

// Правило категорії з успадкуванням: найближче вгору по дереву. tree — categoryTree (батьки раніше за дітей)
function effectiveCats(tree, cats) {
  const out = new Map();
  for (const c of tree) {
    const own = cats[c.id];
    const up = c.parent_id ? out.get(c.parent_id) : undefined;
    const r = own || up;
    if (r) out.set(c.id, r);
  }
  return out;
}

// Політика знижок для людини в магазині — null, якщо меж немає (власник або нічого не налаштовано)
export async function discountPolicy(store, user, trx = db) {
  if (!user || store.isOwner(user)) return null;
  const m = store.memberFor(user);
  if (!m) return null;
  const net = netDiscount(store.network);
  const me = memberDiscount(m.discount_json);
  const needTree = Object.keys(net.cats).length || (me.cats !== "all" && me.ids.length);
  const tree = needTree ? await categoryTree(store.network_id, trx) : [];
  const scope = new Set();
  if (me.cats !== "all") for (const id of me.ids) for (const x of withDescendants(tree, id)) scope.add(x);
  const policy = {
    pct: me.mode === "free" ? null : me.mode === "own" ? me.pct : net.pct,
    check: me.mode === "free" ? null : me.mode === "own" ? me.check : net.check,
    whole: me.whole, promo: me.promo,
    floor: net.floor && !me.below,
    scope: me.cats, scopeIds: scope,
    cats: effectiveCats(tree, net.cats),
  };
  const limited = policy.pct !== null || policy.check !== null || policy.floor || !policy.promo || !policy.whole || policy.scope !== "all" || policy.cats.size;
  return limited ? policy : null;
}

// Короткий опис межі людини — для списку «Хто має свої межі» й рядка учасника: «до 10% · 500 ₴ на чек · крім «Шини»»
export function discountSummary(d, net, names) {
  const parts = [];
  if (d.mode === "free") parts.push("без меж");
  else if (d.mode === "own") {
    parts.push(d.pct === null ? "без меж на товар" : `до ${d.pct}%`);
    if (d.check !== null) parts.push(`${d.check} ₴ на чек`);
  } else parts.push(net.pct === null ? "як за замовчуванням (без меж)" : `як за замовчуванням (до ${net.pct}%)`);
  const list = d.ids.map((id) => names.get(id)).filter(Boolean).map((n) => `«${n}»`).join(", ");
  if (d.cats === "except" && list) parts.push(`крім ${list}`);
  if (d.cats === "only" && list) parts.push(`лише ${list}`);
  if (!d.whole) parts.push("без знижки на чек");
  if (!d.promo) parts.push("не на акційні");
  if (d.below) parts.push("можна дешевше закупівлі");
  return parts.join(" · ");
}
export const isCustom = (d) => d.mode !== "default" || d.cats !== "all" || !d.whole || !d.promo || d.below;

// Для сторінки й кошика: межі без внутрішніх списків (кожен товар має свою найменшу ціну disc_min)
export const policyBrief = (policy) => (policy ? { pct: policy.pct, check: policy.check, whole: policy.whole } : null);

const costOf = (p, store) => (p.is_recipe ? recipeCost(p, store) : toUah(p.purchase_price || 0, p.purchase_currency || "UAH", store.rate));

// Найменша ціна одиниці, за яку людина може продати товар (Decimal). null — меж немає.
// why — чому саме така: pct (межа людини), cat (категорія), none (на цей товар знижку не можна), floor (закупівля), promo
export function minUnitPrice(policy, p, store) {
  if (!policy) return null;
  const catalog = priceUah(p, store);
  const promo = promoPrice(p, store);
  const allowed = promo ?? catalog;
  const catIds = [p.category_id, ...(p.extra_categories || [])].filter(Boolean);
  const res = (min, why) => ({ min: Decimal.min(cents(min), allowed), why });
  // категорії, на які людині не можна давати знижку
  if (policy.scope === "except" && catIds.some((c) => policy.scopeIds.has(c))) return res(allowed, "none");
  if (policy.scope === "only" && !catIds.some((c) => policy.scopeIds.has(c))) return res(allowed, "none");
  let limit = policy.pct, why = "pct";
  for (const c of catIds) {
    const r = policy.cats.get(c);
    if (!r) continue;
    if (r.mode === "none") return res(allowed, "none");
    if (limit === null || r.pct < limit) { limit = r.pct; why = "cat"; }
  }
  let min = limit === null ? D(0) : catalog.times(D(100).minus(D(limit))).div(100);
  if (promo !== null && !policy.promo && min.lt(promo)) { min = promo; why = "promo"; }
  if (policy.floor) {
    const cost = costOf(p, store);
    if (cost.gt(0) && min.lt(cost)) { min = cost; why = "floor"; }
  }
  return res(min, limit === null && why === "pct" ? "free" : why);
}
