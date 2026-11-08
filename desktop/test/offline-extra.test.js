// Каса без зв'язку (src/offline/extra.js): клієнти, категорії, постачальники й повернення — список зі збереженого
// поверх черги, кожна дія — операція в черзі з тимчасовим id, перевірки як на сервері.
import { test } from "node:test";
import assert from "node:assert/strict";
import { OfflineEngine } from "../src/offline/engine.js";

const rows = [{ id: 1, name: "Кава", sku: "1001", qty: "5", min: "1", low: false, qty_positive: true, unit: "pcs", cart: { id: 1, name: "Кава", price: "250.00", stock: "5" } }];
const receipt = { ok: true, id: 70, number: "8188436486", offline_number: null, eb_number: "12", allowed: true, date: "08.11.2026 12:05", deadline: "22.11.2026",
  payment: "Готівка", payment_code: "cash", total: "500,00 ₴",
  lines: [{ idx: 0, name: "Кава", sku: "1001", product_id: 1, unit: "шт", whole: true, price: "250.00", sold: "2", available: "2", excise: null }] };
const cardReceipt = { ...receipt, id: 71, number: "8188436487", payment_code: "card" };

function manager() {
  let q = { ops: [], failed: [], seq: 0, chain: null, temps: {} };
  const can = { sell: true, customers: true, customer_add: true, customer_edit: true, customer_delete: true, returns: true, product_add: true, product_edit: true };
  const cache = {
    "/api/me": { ok: true, user: { id: 9 } },
    "/api/stores/1/ctx": { ok: true, can, store: { rate: "41" } },
    "/api/stores/1/customers": { ok: true, can_add: true, customers: [{ id: 5, phone: "0671112233", phone_text: "067 111 22 33", name: "Іваненко Петро", short_name: "Іваненко П.", initials: "П", bonus: "12.00", note: "" }], total: 1 },
    "/api/stores/1/categories": { ok: true, categories: [{ id: 3, name: "Олива", parent_id: null, path: "Олива", depth: 0, n: 2 }] },
    "/api/stores/1/suppliers": { ok: true, rows: [{ id: 8, name: "Мотул Україна", phone: "", email: "", note: "" }] },
    "/api/stores/1/offline/receipts": { ok: true, receipts: [receipt, cardReceipt] },
  };
  const state = { user: { id: 9, short_name: "Коваль О." }, can, units: { pcs: "шт" }, sale: {}, store: { name: "Т" }, prro: { mode: "off" } };
  const m = {
    unavailable: "недоступно", global: () => ({ me: cache["/api/me"] }), cached: (k) => cache[k] ?? null,
    snap: () => ({ rows, meta: {}, state }), queue: () => q, saveQueue: (_id, x) => { q = x; }, changed: () => {}, status: () => ({}),
  };
  return { engine: new OfflineEngine(m), q: () => q };
}
const call = (e, method, url, body) => e.handle(method, "ebox-offline://app" + url, body);

test("клієнти без зв'язку: новий, той самий телефон — ні, пошук за телефоном у кошику, зміна, видалення нового", async () => {
  const { engine, q } = manager();
  let r = await call(engine, "POST", "/api/stores/1/customers", { phone: "067 444 55 66", name: "Сидоренко Оля" });
  assert.equal(r.json.ok, true, r.json.error);
  assert.equal(r.json.total, 2);
  const op = q().ops[0];
  assert.equal(op.kind, "customer"); assert.equal(op.action, "create"); assert.ok(op.temp_id < 0);
  r = await call(engine, "POST", "/api/stores/1/customers", { phone: "0674445566", name: "Двійник" });
  assert.equal(r.json.ok, false);                                                 // такий телефон уже є
  r = await call(engine, "GET", "/api/stores/1/customers/lookup?phone=0674445566");
  assert.equal(r.json.found, true); assert.equal(r.json.name, "Сидоренко Оля");
  r = await call(engine, "GET", "/api/stores/1/customers.json?q=іван");
  assert.deepEqual(r.json.customers.map((c) => c.id), [5]);
  r = await call(engine, "POST", "/api/stores/1/customers/5", { phone: "0671112233", name: "Іваненко Петро Іванович", note: "VIP" });
  assert.equal(r.json.ok, true, r.json.error);
  assert.equal(q().ops[1].action, "edit"); assert.equal(q().ops[1].customer_id, 5);
  assert.equal(r.json.customers.find((c) => c.id === 5).note, "VIP");
  r = await call(engine, "POST", `/api/stores/1/customers/${op.temp_id}/delete`);
  assert.equal(r.json.ok, true, r.json.error);
  assert.equal(q().ops.length, 1);                                                // новий і не відправлений — зник із черги
  r = await call(engine, "POST", "/api/stores/1/customers/5/delete");
  assert.equal(q().ops[1].action, "delete"); assert.equal(q().ops[1].name, "Іваненко Петро Іванович");
});

test("категорії й постачальники без зв'язку: нові з тимчасовим id, підкатегорія, дублікати — ні", async () => {
  const { engine, q } = manager();
  let r = await call(engine, "POST", "/api/stores/1/categories", { name: "Олива" });
  assert.equal(r.json.ok, false);                                                 // така вже є
  r = await call(engine, "POST", "/api/stores/1/categories", { name: "Моторна", parent_id: 3 });
  assert.equal(r.json.ok, true, r.json.error);
  assert.equal(r.json.category.path, "Олива / Моторна");
  const tmp = r.json.category.id;
  assert.ok(tmp < 0);
  r = await call(engine, "POST", `/api/stores/1/categories/${tmp}`, { name: "Моторна 4T", parent_id: 3 });
  assert.equal(r.json.ok, true, r.json.error);
  r = await call(engine, "GET", "/api/stores/1/categories");
  assert.ok(r.json.categories.some((c) => c.path === "Олива / Моторна 4T"));
  assert.deepEqual(q().ops.map((o) => [o.kind, o.action]), [["category", "create"], ["category", "edit"]]);
  r = await call(engine, "POST", "/api/stores/1/suppliers", { name: "мотул україна" });
  assert.equal(r.json.ok, false);
  r = await call(engine, "POST", "/api/stores/1/suppliers", { name: "Ліквімолі", phone: "050 123 45 67" });
  assert.equal(r.json.ok, true, r.json.error);
  assert.ok(r.json.supplier.id < 0); assert.equal(r.json.supplier.phone, "0501234567");
  r = await call(engine, "GET", "/api/stores/1/suppliers");
  assert.deepEqual(r.json.rows.map((s) => s.name), ["Мотул Україна", "Ліквімолі"]);
});

test("повернення без зв'язку: чек із збережених, готівкою — у чергу, залишок повертається; картка й «забагато» — ні", async () => {
  const { engine, q } = manager();
  let r = await call(engine, "GET", "/api/stores/1/returns/lookup?number=8188436486");
  assert.equal(r.json.ok, true, r.json.error);
  assert.equal(r.json.lines[0].available, "2");
  r = await call(engine, "POST", "/api/stores/1/returns", { receipt_id: 70, items: [{ idx: 0, qty: 3 }] });
  assert.equal(r.json.ok, false);                                                 // продано лише 2
  r = await call(engine, "POST", "/api/stores/1/returns", { receipt_id: 70, items: [{ idx: 0, qty: 1 }] });
  assert.equal(r.json.ok, true, r.json.error);
  assert.equal(q().ops[0].kind, "return"); assert.equal(q().ops[0].receipt_id, 70); assert.equal(q().ops[0].total, "250.00");
  r = await call(engine, "GET", "/api/stores/1/returns/lookup?number=8188436486");
  assert.equal(r.json.lines[0].available, "1");                                   // мінус повернення в черзі
  r = await call(engine, "GET", "/api/stores/1/products/rows?ids=1");
  assert.equal(r.json.rows[0].qty, "6");                                          // повернене — назад на склад
  r = await call(engine, "POST", "/api/stores/1/returns", { receipt_id: 71, items: [{ idx: 0, qty: 1 }] });
  assert.equal(r.json.ok, false);                                                 // на картку — коли буде зв'язок
  r = await call(engine, "GET", "/api/stores/1/returns/lookup?number=1");
  assert.equal(r.json.ok, false);
});
