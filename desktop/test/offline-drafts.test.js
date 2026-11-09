// Спільні незавершені документи «Запасів» без зв'язку (src/offline/drafts.js): останній відомий стан + свої дії,
// один запис черги на документ (версія, яку бачили, і дії по порядку), «провести» / «видалити» — після злиття на сервері;
// документ, якого сервер ще не знає, проводиться одразу як звичайний документ без зв'язку.
import { test } from "node:test";
import assert from "node:assert/strict";
import { OfflineEngine } from "../src/offline/engine.js";

const rows = [
  { id: 1, name: "Кава зернова", sku: "1001", qty: "5", unit: "pcs", unit_label: "шт", cart: { stock: "5" },
    form: { purchase_price: "150", purchase_currency: "UAH", sale_price: "250", sale_currency: "UAH" } },
  { id: 2, name: "Чай чорний", sku: "4820000000001", qty: "2", unit: "pcs", unit_label: "шт", cart: { stock: "2" } },
];
const shared = { uid: "D1", kind: "income", status: "open", version: 4, author: "Петренко І.", started: "08.11.2026 10:15", people: ["Петренко І."],
  state: { head: { date: "", time: "", wh: "7", supplier: "", comment: "" }, lines: [{ id: 2, qty: "3", buy: "", buyCur: "UAH", sale: "", saleCur: "UAH", who: ["Петренко І."] }],
    conflicts: [], note: null }, items: { 2: { id: 2, name: "Чай чорний", unit: "шт", qty: 2 } } };

function manager({ can = {} } = {}) {
  let q = { ops: [], failed: [], seq: 0, chain: null, temps: {}, pc: 9001 };
  const state = { ws: null, user: { id: 9, short_name: "Коваль О." }, units: { pcs: "шт" }, sale: {}, prro: { mode: "off" },
    can: { sell: true, see_cost: true, product_edit: true, stock_docs: true, stock_income: true, stock_writeoff: true, stock_inventory: true, ...can } };
  const cache = { "/api/me": { ok: true, user: { id: 9 } }, "/api/stores/1/ctx": { ok: true, store: { rate: "41.0000" }, warehouses: [{ id: 7, name: "Магазин", is_store: true }] } };
  const m = {
    unavailable: "недоступно",
    global: () => ({ me: cache["/api/me"] }), cached: (k) => cache[k] ?? null,
    snap: () => ({ rows, meta: {}, state }), queue: () => q, saveQueue: (_id, x) => { q = x; },
    draftCache: () => ({ drafts: [shared] }), recent: () => null, status: () => ({}), changed: () => {},
  };
  return { engine: new OfflineEngine(m), q: () => q };
}
const call = (e, method, url, body) => e.handle(method, "https://ebox.org.ua" + url, body);
const qty = (d, id) => d.state.lines.find((l) => l.id === id)?.qty ?? null;

test("без зв'язку видно останній відомий стан спільного документа, а поверх — свої дії; один запис черги на документ", async () => {
  const { engine, q } = manager();
  let r = await call(engine, "GET", "/api/stores/1/stock/drafts?kind=income");
  assert.equal(r.json.drafts.length, 1);
  assert.equal(qty(r.json.drafts[0], 2), "3");
  assert.equal(r.json.drafts[0].author, "Петренко І.");
  r = await call(engine, "POST", "/api/stores/1/stock/drafts/D1/ops", { src: "PC", base: 4, ops: [{ uid: "a1", type: "add", id: 2, d: "2" }, { uid: "a2", type: "add", id: 1, d: "1", init: { buy: "150" } }] });
  assert.equal(r.json.ok, true, r.json.error);
  assert.equal(qty(r.json.draft, 2), "5");
  assert.equal(qty(r.json.draft, 1), "1");
  assert.equal(r.json.draft.items[1].name, "Кава зернова");
  assert.ok(r.json.draft.people.includes("Коваль О."));
  // продаж між діями: запис документа переїжджає в кінець черги, дії — в той самий запис; повтор uid не задвоює
  await call(engine, "POST", "/api/stores/1/sell", { payment: "cash", items: [{ id: 1, qty: 1 }], cash_given: "300" });
  r = await call(engine, "POST", "/api/stores/1/stock/drafts/D1/ops", { src: "PC", base: 4, ops: [{ uid: "a2", type: "add", id: 1, d: "1" }, { uid: "a3", type: "set", id: 1, qty: "4" }] });
  const drafts = q().ops.filter((o) => o.kind === "draft");
  assert.equal(drafts.length, 1);
  assert.equal(q().ops.at(-1), drafts[0]);
  assert.deepEqual(drafts[0].ops.map((o) => o.uid), ["a1", "a2", "a3"]);
  assert.equal(drafts[0].base, 4, "версія, яку бачили до роботи без зв'язку");
  assert.equal(drafts[0].dkind, "income");
  assert.equal(qty((await call(engine, "GET", "/api/stores/1/stock/drafts/D1")).json.draft, 1), "4");
});

test("«Провести» спільний документ без зв'язку — після звірки на сервері; «Видалити» — теж на сервері", async () => {
  const { engine, q } = manager();
  await call(engine, "POST", "/api/stores/1/stock/drafts/D1/ops", { src: "PC", base: 4, ops: [{ uid: "b1", type: "add", id: 2, d: "1" }] });
  let r = await call(engine, "POST", "/api/stores/1/stock/drafts/D1/post", { version: 4 });
  assert.equal(r.json.ok, true, r.json.error);
  assert.match(r.json.message, /зв'язок/);
  const e = q().ops.find((o) => o.kind === "draft");
  assert.equal(e.post, true);
  assert.equal(q().ops.filter((o) => o.kind === "stock").length, 0, "звичайного документа без звірки не робимо");
  r = await call(engine, "GET", "/api/stores/1/stock/drafts?kind=income");
  assert.equal(r.json.drafts.length, 0, "у списку незавершених його вже немає");
  const { engine: e2, q: q2 } = manager();
  await call(e2, "POST", "/api/stores/1/stock/drafts/D1/drop");
  assert.equal(q2().ops.find((o) => o.kind === "draft").drop, true);
});

test("документ, розпочатий без зв'язку (сервер його ще не знає): проведення — одразу звичайним документом без зв'язку", async () => {
  const { engine, q } = manager();
  let r = await call(engine, "POST", "/api/stores/1/stock/drafts/N1/ops", { kind: "writeoff", src: "PC", base: 0,
    ops: [{ uid: "c1", type: "add", id: 1, d: "2" }, { uid: "c2", type: "head", head: { comment: "Бій" } }] });
  assert.equal(r.json.draft.local, true);
  r = await call(engine, "GET", "/api/stores/1/stock/drafts?kind=writeoff");
  assert.equal(r.json.drafts.length, 1);
  r = await call(engine, "POST", "/api/stores/1/stock/drafts/N1/post", {});
  assert.equal(r.json.ok, true, r.json.error);
  assert.deepEqual(q().ops.map((o) => o.kind), ["stock"]);
  assert.equal(q().ops[0].body.comment, "Бій");
  r = await call(engine, "GET", "/api/stores/1/products/rows?ids=1");
  assert.equal(r.json.rows[0].qty, "3", "списано з залишку каси");
  // почате без зв'язку й видалене — просто зникає з черги
  await call(engine, "POST", "/api/stores/1/stock/drafts/N2/ops", { kind: "income", src: "PC", base: 0, ops: [{ uid: "c3", type: "add", id: 2, d: "1" }] });
  await call(engine, "POST", "/api/stores/1/stock/drafts/N2/drop");
  assert.equal(q().ops.filter((o) => o.kind === "draft").length, 0);
});

test("без права на цей вид документа — ні бачити, ні змінювати", async () => {
  const { engine, q } = manager({ can: { stock_income: false } });
  let r = await call(engine, "GET", "/api/stores/1/stock/drafts?kind=income");
  assert.equal(r.json.drafts.length, 0);
  r = await call(engine, "POST", "/api/stores/1/stock/drafts/D1/ops", { src: "PC", base: 4, ops: [{ uid: "d1", type: "add", id: 2, d: "1" }] });
  assert.equal(r.json.ok, false);
  assert.equal(q().ops.length, 0);
});

test("розбіжність, відома з останнього стану, вирішується й без зв'язку: одразу видно вибране число, на сервер — вибір", async () => {
  const { engine, q } = manager();
  shared.state.conflicts = [{ id: "c1", type: "qty", product: 2, base: "0", same: true,
    a: { who: ["Петренко І."], value: "3", delta: "3" }, b: { who: ["Коваль О."], value: "3", delta: "3", offline: true } }];
  try {
    let r = await call(engine, "GET", "/api/stores/1/stock/drafts/D1");
    assert.equal(r.json.draft.conflicts, 1);
    r = await call(engine, "POST", "/api/stores/1/stock/drafts/D1/post", {});
    assert.equal(r.json.ok, false, "з розбіжністю не проводиться");
    r = await call(engine, "POST", "/api/stores/1/stock/drafts/D1/ops", { src: "PC", base: 4, ops: [{ uid: "r1", type: "resolve", conflict: "c1", pick: "both" }] });
    assert.equal(r.json.draft.conflicts, 0);
    assert.equal(qty(r.json.draft, 2), "6", "врахувати кожне: 3 + 3");
    assert.deepEqual(q().ops.at(-1).ops.map((o) => o.type), ["resolve"]);
  } finally { shared.state.conflicts = []; }
});

test("інвентаризація без зв'язку: що ще не пораховано — зі збереженого каталогу; «вважати нулем» — лише на сервері", async () => {
  const { engine, q } = manager();
  await call(engine, "POST", "/api/stores/1/stock/drafts/I1/ops", { kind: "inventory", src: "PC", base: 0, ops: [{ uid: "i1", type: "set", id: 1, qty: "4" }] });
  let r = await call(engine, "GET", "/api/stores/1/stock/drafts/I1/uncounted");
  assert.deepEqual([r.json.total, r.json.counted, r.json.left], [2, 1, 1]);
  assert.deepEqual(r.json.items.map((p) => p.id), [2]);
  r = await call(engine, "POST", "/api/stores/1/stock/drafts/I1/post", { rest: "zero" });
  assert.equal(r.json.ok, false, "документ знає лише ця каса — обнулити непораховане без сервера не можна");
  r = await call(engine, "POST", "/api/stores/1/stock/drafts/I1/post", {});
  assert.equal(r.json.ok, true, r.json.error);
  assert.deepEqual(q().ops.map((o) => o.kind), ["stock"]);
});
