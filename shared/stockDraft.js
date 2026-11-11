// Спільний незавершений документ «Запасів» (прихід, списання, інвентаризація): стан і операції над ним.
// Той самий код — на сервері (журнал операцій документа), на сайті (свої ще не відправлені операції поверх стану сервера)
// і в програмі для ПК без зв'язку (операції в черзі поверх останнього відомого стану).
//
// Стан: { head: {date, time, wh, supplier, comment}, lines: [{id, qty, buy, buyCur, sale, saleCur, who: [імена]}],
//         conflicts: [...], note }
// Операція (від сайту / каси): { uid, type, … }
//   add   {id, d, init?, top?} — додати d до кількості (скан, «+», «−» — d від'ємне); рядка немає — з'являється (init — ціни картки);
//                          top — скан: рядок стає останнім (на екрані список — від нового до старого, тож щойно відсканований — угорі)
//   set   {id, qty, init?} — кількість, як її вписали (інвентаризація: фактично)
//   del   {id}             — прибрати рядок
//   price {id, buy?, buyCur?, sale?, saleCur?} — ціни приходу
//   head  {head: {…}}      — дата, час, склад, постачальник, коментар
//   resolve {conflict, pick} — вибір у розбіжності після роботи без зв'язку (pick: a | b | both)

export const QTY_OPS = new Set(["add", "set", "del"]);
// to — переміщення: склад «куди»; req — «1»: запит товару (склад «звідки» відправить сам); scope — категорія інвентаризації, blind — «наосліп»
export const HEAD_KEYS = ["date", "time", "wh", "to", "req", "supplier", "comment", "scope", "blind"];
const PRICE_KEYS = ["buy", "buyCur", "sale", "saleCur"];

export const num = (v) => { const n = Number(String(v ?? "").trim().replace(",", ".")); return Number.isFinite(n) ? n : 0; };
export const fix = (n) => String(Math.round(n * 1000) / 1000);
const str = (v, max = 32) => String(v ?? "").trim().slice(0, max);
const cur = (v) => (v === "USD" ? "USD" : "UAH");

export const emptyState = (head = {}) => ({ head: { date: "", time: "", wh: "", to: "", supplier: "", comment: "", scope: "", blind: "", ...cleanHead(head) }, lines: [], conflicts: [], note: null });
export function cleanHead(h = {}) {
  const out = {};
  for (const k of HEAD_KEYS) if (h[k] !== undefined && h[k] !== null) out[k] = str(h[k], k === "comment" ? 255 : 32);
  return out;
}
export const clone = (s) => JSON.parse(JSON.stringify(s));
export const lineOf = (state, id) => state.lines.find((l) => l.id === Number(id)) || null;

function newLine(id, init) {
  const l = { id: Number(id), qty: "0", buy: "", buyCur: "UAH", sale: "", saleCur: "UAH", who: [] };
  if (init) for (const k of PRICE_KEYS) if (init[k] !== undefined && init[k] !== null) l[k] = k.endsWith("Cur") ? cur(init[k]) : str(init[k]);
  return l;
}
const touch = (l, who) => { if (who && !l.who.includes(who)) l.who.push(who); };

// Застосувати операцію до стану (змінює state). Повертає id товару, якого вона торкнулась (або null)
export function applyOp(state, op, who = "") {
  if (!op || typeof op !== "object") return null;
  const id = Number(op.id);
  if (op.type === "head") { Object.assign(state.head, cleanHead(op.head || {})); return null; }
  if (!Number.isInteger(id) || id === 0) return null;
  let l = lineOf(state, id);
  if (op.type === "del") { if (l) state.lines = state.lines.filter((x) => x !== l); return id; }
  if (op.type === "add" || op.type === "set") {
    if (!l) { l = newLine(id, op.init); state.lines.push(l); }
    else if (op.top && state.lines[state.lines.length - 1] !== l) { state.lines = state.lines.filter((x) => x !== l); state.lines.push(l); }
    l.qty = op.type === "add" ? fix(Math.max(0, num(l.qty) + num(op.d))) : str(op.qty, 16);
    touch(l, who);
    return id;
  }
  if (op.type === "price") {
    if (!l) return null;
    for (const k of PRICE_KEYS) if (op[k] !== undefined && op[k] !== null) l[k] = k.endsWith("Cur") ? cur(op[k]) : str(op[k]);
    touch(l, who);
    return id;
  }
  return null;
}

// Стан + ще не відправлені операції (сайт, каса без зв'язку)
export function withPending(state, ops, who) {
  const s = clone(state);
  for (const op of ops || []) {
    if (op.type === "resolve") resolveConflict(s, op, who);
    else applyOp(s, op, who);
  }
  return s;
}

// Що показати для розбіжності: варіанти й підсумок кожного.
//   qty: a — те, що вже було на сервері; b — те, що прийшло пізніше (без зв'язку). same — однакова кількість додана обома:
//   «один раз» (= a) чи «кожне» (= both). Видалений рядок (value null) — лише a або b.
export function conflictOptions(c) {
  if (c.type === "price") return [{ pick: "a", value: c.a.value }, { pick: "b", value: c.b.value }];
  const removed = c.a.value === null || c.b.value === null;
  const both = removed ? null : fix(Math.max(0, num(c.base) + num(c.a.delta) + num(c.b.delta)));
  if (c.same && !removed) return [{ pick: "a", value: c.a.value, once: true }, { pick: "both", value: both, each: true }];
  return removed ? [{ pick: "a", value: c.a.value }, { pick: "b", value: c.b.value }]
    : [{ pick: "a", value: c.a.value }, { pick: "b", value: c.b.value }, { pick: "both", value: both }];
}

// Вибір у розбіжності кількості → нова кількість рядка (null — рядок прибрати).
// current — кількість зараз (поки розбіжність чекала, рядок могли ще змінити — ці зміни зберігаються поверх вибору)
export function resolvedQty(c, pick, current) {
  const opt = conflictOptions(c).find((o) => o.pick === pick);
  if (!opt) return undefined;
  if (opt.value === null) return null;
  if (current === null || current === undefined || c.a.value === null) return opt.value;
  return fix(Math.max(0, num(opt.value) + num(current) - num(c.a.value)));
}

// Вибір у розбіжності → стан (змінює state). Повертає id товару або null (розбіжність уже вирішили — нічого не робимо)
export function resolveConflict(state, op, who = "") {
  const c = state.conflicts.find((x) => x.id === op.conflict);
  if (!c) return null;
  let l = lineOf(state, c.product);
  if (c.type === "price") {
    if (l) { Object.assign(l, (op.pick === "b" ? c.b : c.a).value); touch(l, who); }
  } else {
    const q = resolvedQty(c, op.pick, l ? l.qty : null);
    if (q === undefined) return null;
    if (q === null) state.lines = state.lines.filter((x) => x !== l);
    else {
      if (!l) { l = { ...newLine(c.product), ...(c.b.line || c.a.line || {}), id: c.product, who: [] }; state.lines.push(l); }
      l.qty = q;
      const add = op.pick === "a" ? c.a.who : op.pick === "b" ? c.b.who : [...c.a.who, ...c.b.who];
      for (const w of add) touch(l, w);
    }
  }
  state.conflicts = state.conflicts.filter((x) => x !== c);
  return c.product;
}
