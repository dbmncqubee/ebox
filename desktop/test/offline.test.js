// Каса без зв'язку (src/offline/engine.js, fiscal.js): каталог із залишками мінус продане, продаж у чергу, чек,
// новий товар; офлайн-документи ПРРО — ланцюжок номерів, контрольні числа, геш попереднього документа, схема ДПС.
// Підпис — підставний (справжній ключ КЕП у тестах не потрібен), формат документа перевіряє схема сервера.
import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import iconv from "iconv-lite";
import { OfflineEngine } from "../src/offline/engine.js";
import { chainFrom, whyNot, kyivNow } from "../src/offline/fiscal.js";
import { controlNumber, controlString } from "../src/vendor/shared/prro-offline.js";
import { validate } from "../../server/src/services/prro/xmldocs.js";

const seller = { tin: "3809007252", org_name: "ФОП Тест", point_name: "Магазин", point_addr: "Київ", fiscal_num: "4000000001", local_num: 1, ipn: "" };
const lease = { fiscal_num: "4000000001", testing: false, seller, next_local_num: 41,
  session: { id: "179625192271939", seed: "123456789", next: 1, begun: false, prev_hash: null },
  shift: { id: 7, day: kyivNow().day, signer_name: "Петренко І. П." } };
const cart = (id, name, price, stock, extra = {}) => ({ id, name, sku: String(1000 + id), price, base_price: null, promo: "", stock, whole: true,
  bonus: { mode: "inherit" }, unitLabel: "шт", excise: false, weighed: false, alcohol: false, ...extra });
const rows = [
  { id: 1, name: "Кава зернова", sku: "1001", code: "", qty: "5", min: "1", low: false, qty_positive: true, unit: "pcs", category_id: 3, cart: cart(1, "Кава зернова", "250.00", "5"),
    purchase: { uah: "150,00 ₴", orig: null }, sale: { uah: "250,00 ₴", orig: null }, label: { id: 1, name: "Кава зернова", price: "225.00" },
    form: { sku: "1001", code: "", name: "Кава зернова", purchase_price: "150", purchase_currency: "UAH", sale_price: "250", sale_currency: "UAH", market_same: true,
      quantity: "5", unit: "pcs", min_stock: "1", description: "", promo_mode: "percent", promo_value: "10", promo_scope: "both", promo_from: "", promo_to: "",
      kind: "product", category_id: "3", params: "[]", uktzed: "", excise: false, vat: "" } },
  { id: 2, name: "Чай чорний", sku: "4820000000001", code: "", qty: "2", min: "1", low: false, qty_positive: true, unit: "pcs", category_id: 4, cart: cart(2, "Чай чорний", "80.00", "2") },
];
const sale = { 1: { number: 1, sku: "1001", name: "Кава зернова", unit: "pcs", catalog: "250.00", promo: "225.00", stock: "5", uktzed: "", rexcise: false, vat: "", stamps: false, alcohol: false, recipe: null },
  2: { number: 2, sku: "4820000000001", name: "Чай чорний", unit: "pcs", catalog: "80.00", promo: null, stock: "2", uktzed: "", rexcise: false, vat: "", stamps: false, alcohol: false, recipe: null } };

function manager({ fiscal = false } = {}) {
  let q = { ops: [], failed: [], seq: 0, chain: fiscal ? chainFrom(lease) : null, temps: {} };
  const state = { ws: { id: 3, name: "Каса 1" }, user: { id: 9, short_name: "Коваль О." }, store: { name: "Кава на розі", address: "Київ", alc: null },
    can: { sell: true, discount: false, product_add: true, fiscal_choice: false, product_edit: true, product_delete: true, see_cost: true,
      stock_docs: true, stock_income: true, stock_writeoff: true, stock_inventory: true }, units: { pcs: "шт" }, template: null, sale,
    prro: { mode: fiscal ? "live" : "off", lease: fiscal ? lease : null, fp: fiscal ? { ...seller } : null } };
  const cache = { "/api/me": { ok: true, user: { id: 9 } }, "/api/stores/1/categories": { ok: true, categories: [{ id: 3, parent_id: null }, { id: 5, parent_id: 3 }] },
    "/api/stores/1/ctx": { ok: true, store: { rate: "41.0000", vat: null } } };
  const m = {
    unavailable: "недоступно", saved: 0,
    global: () => ({ me: cache["/api/me"] }), cached: (k) => cache[k] ?? null,
    snap: () => ({ rows, meta: { next_sku: "200000000005" }, state }), queue: () => q,
    saveQueue: (_id, x) => { q = x; m.saved++; }, recent: () => null, status: () => ({}), changed: () => {},
    key: () => ({ key: "", password: "", certs: [] }),
    signer: () => async (bytes) => Buffer.concat([Buffer.from("SIGNED:"), bytes]),
  };
  return { m, engine: new OfflineEngine(m), q: () => q };
}
const call = (e, method, url, body) => e.handle(method, "ebox-offline://app" + url, body);

test("каталог без зв'язку: пошук, категорія з підкатегоріями, скан, залишок мінус продане", async () => {
  const { engine } = manager();
  let r = await call(engine, "GET", "/api/stores/1/products/rows?q=кава");
  assert.equal(r.json.total, 1);
  r = await call(engine, "GET", "/api/stores/1/products/rows?q=4820000000001&scan=1");
  assert.equal(r.json.sku_id, 2);
  r = await call(engine, "GET", "/api/stores/1/products/rows?cat=3");
  assert.deepEqual(r.json.rows.map((x) => x.id), [1]);
  r = await call(engine, "POST", "/api/stores/1/sell", { payment: "cash", items: [{ id: 1, qty: 2 }], cash_given: "500" });
  assert.equal(r.json.ok, true, r.json.error);
  r = await call(engine, "GET", "/api/stores/1/products/rows?ids=1");
  assert.equal(r.json.rows[0].qty, "3");
  assert.equal(r.json.rows[0].cart.stock, "3");
  // більше, ніж лишилось на цій касі, — ні
  r = await call(engine, "POST", "/api/stores/1/sell", { payment: "card", items: [{ id: 1, qty: 4 }] });
  assert.equal(r.json.ok, false);
  assert.match(r.json.error, /Недостатньо/);
  // невідоме — «без зв'язку недоступно», але не «помилка мережі»
  r = await call(engine, "GET", "/api/stores/1/reports");
  assert.equal(r.status, 200);
  assert.equal(r.json.ok, false);
});

test("продаж без зв'язку: ціна з акцією, знижка лише з правом, черга, чек", async () => {
  const { engine, q } = manager();
  let r = await call(engine, "POST", "/api/stores/1/sell", { payment: "cash", items: [{ id: 1, qty: 1, price: 200 }] });
  assert.equal(r.json.ok, false);                                    // нижче акційної — без права «Знижки» не можна
  r = await call(engine, "POST", "/api/stores/1/sell", { payment: "cash", items: [{ id: 1, qty: 1 }, { id: 2, qty: 1 }], cash_given: "400", phone: "0671234567", dry_run: true });
  assert.equal(r.json.due, "305.00");
  assert.equal(q().ops.length, 0);
  r = await call(engine, "POST", "/api/stores/1/sell", { payment: "cash", items: [{ id: 1, qty: 1 }, { id: 2, qty: 1 }], cash_given: "400", phone: "0671234567" });
  assert.equal(r.json.ok, true, r.json.error);
  assert.equal(r.json.number, "О3-1");
  const op = q().ops[0];
  assert.equal(op.kind, "sale");
  assert.equal(op.total, "305.00");
  assert.equal(op.lines[0].original_price, "250.00");               // акція — ціна до знижки в рядку
  assert.equal(op.fiscal, null);
  const rc = await call(engine, "GET", r.json.receipt_url);
  assert.match(rc.json.html, /Кава зернова/);
  assert.match(rc.json.html, /О3-1/);
  assert.match(rc.json.html, /РЕШТА/);
  r = await call(engine, "POST", "/api/stores/1/sell", { payment: "cash", items: [{ id: 1, qty: 1 }], bonus_spend: "10", phone: "0671234567" });
  assert.equal(r.json.ok, false);                                    // бонуси списуються лише із зв'язком
});

test("новий товар без зв'язку: тимчасовий id, у каталозі й кошику, продаж ним", async () => {
  const { engine, q } = manager();
  let r = await call(engine, "POST", "/api/stores/1/products", { name: "Печиво", sale_price: "35", quantity: "10", unit: "pcs" });
  assert.equal(r.json.ok, true, r.json.error);
  const id = r.json.id;
  assert.ok(id < 0);
  r = await call(engine, "GET", "/api/stores/1/products/rows?q=печиво");
  assert.equal(r.json.rows[0].id, id);
  r = await call(engine, "POST", "/api/stores/1/sell", { payment: "cash", items: [{ id, qty: 2 }] });
  assert.equal(r.json.ok, true, r.json.error);
  assert.equal(q().ops[0].kind, "product");
  assert.equal(q().ops[0].body.sku, "");                             // артикул EBox видасть сервер
  assert.equal(q().ops[1].lines[0].product_id, id);
});

test("зміна товару без зв'язку: нова ціна в таблиці й у продажу, на сервер — різниця кількості", async () => {
  const { engine, q } = manager();
  const form = rows[0].form;
  let r = await call(engine, "POST", "/api/stores/1/sell", { payment: "cash", items: [{ id: 1, qty: 1 }] });
  assert.equal(r.json.ok, true, r.json.error);                       // лишилось 4
  r = await call(engine, "POST", "/api/stores/1/products/1/edit?wh=1", { ...form, name: "Кава арабіка", sale_price: "300", promo_mode: "none", quantity: "10" });
  assert.equal(r.json.ok, true, r.json.error);
  const op = q().ops[1];
  assert.equal(op.kind, "edit");
  assert.equal(op.qty_delta, 6);                                     // було 4 — стало 10
  r = await call(engine, "GET", "/api/stores/1/products/rows?ids=1");
  const row = r.json.rows[0];
  assert.equal(row.name, "Кава арабіка");
  assert.equal(row.qty, "10");
  assert.equal(row.cart.price, "300.00");
  assert.equal(row.promo, null);
  assert.equal(row.form.quantity, "10");
  r = await call(engine, "POST", "/api/stores/1/sell", { payment: "cash", items: [{ id: 1, qty: 1 }] });
  assert.equal(q().ops[2].total, "300.00");
  assert.equal(q().ops[2].lines[0].name, "Кава арабіка");
  // артикул іншого товару — ні
  r = await call(engine, "POST", "/api/stores/1/products/1/edit", { ...form, sku: "4820000000001" });
  assert.equal(r.json.ok, false);
  assert.ok(r.json.errors.sku);
});

test("видалення товару без зв'язку; новий товар — зміна й видалення прямо в черзі", async () => {
  const { engine, q } = manager();
  let r = await call(engine, "POST", "/api/stores/1/products/2/delete");
  assert.equal(r.json.ok, true, r.json.error);
  assert.equal(q().ops[0].kind, "delete");
  r = await call(engine, "GET", "/api/stores/1/products/rows");
  assert.deepEqual(r.json.rows.map((x) => x.id), [1]);
  r = await call(engine, "POST", "/api/stores/1/sell", { payment: "cash", items: [{ id: 2, qty: 1 }] });
  assert.equal(r.json.ok, false);
  // новий товар: кожна зміна — окремою операцією в черзі (видно в журналі й лічильнику; сервер у тій самій пачці
  // спершу створить товар); артикул, виданий касою, не надсилається. Видалення без продажів — прибирає все з черги
  r = await call(engine, "POST", "/api/stores/1/products", { name: "Печиво", sale_price: "35", quantity: "10", unit: "pcs" });
  const id = r.json.id;
  r = await call(engine, "GET", `/api/stores/1/products/rows?ids=${id}`);
  r = await call(engine, "POST", `/api/stores/1/products/${id}/edit`, { ...r.json.rows[0].form, sale_price: "40", quantity: "12" });
  assert.equal(r.json.ok, true, r.json.error);
  assert.equal(q().ops.length, 3);
  assert.equal(q().ops[2].kind, "edit");
  assert.equal(q().ops[2].product_id, id);
  assert.equal(q().ops[2].body.sale_price, "40");
  assert.equal(q().ops[2].qty_delta, 2);
  assert.equal(q().ops[2].body.sku, "");
  r = await call(engine, "GET", `/api/stores/1/products/rows?ids=${id}`);
  assert.equal(r.json.rows[0].qty, "12");
  r = await call(engine, "POST", `/api/stores/1/products/${id}/delete`);
  assert.equal(r.json.ok, true, r.json.error);
  assert.equal(q().ops.length, 1);
  assert.deepEqual(q().temps, {});
});

test("«Запаси» без зв'язку: прихід із новою ціною, списання, інвентаризація, журнал і перегляд документа", async () => {
  const { engine, q } = manager();
  const doc = (kind, lines, extra = {}) => call(engine, "POST", "/api/stores/1/stock", { kind, warehouse_id: "", date: "2020-01-02", time: "10:00", lines, ...extra });
  let r = await call(engine, "GET", "/api/stores/1/products/find?doc=1&q=кава");
  assert.equal(r.json.items[0].id, 1);
  assert.equal(r.json.items[0].qty, "5");
  assert.deepEqual(r.json.items[0].buy, { price: "150", currency: "UAH" });
  r = await doc("income", [{ id: 1, qty: "3", buy_price: "160", buy_currency: "UAH", sale_price: "280", sale_currency: "UAH" }]);
  assert.equal(r.json.ok, true, r.json.error);
  assert.match(r.json.message, /Прихід №О3-1 проведено/);
  r = await call(engine, "GET", "/api/stores/1/products/rows?ids=1");
  assert.equal(r.json.rows[0].qty, "8");
  assert.equal(r.json.rows[0].cart.price, "252.00");                 // нова ціна 280 з акцією −10%
  r = await doc("writeoff", [{ id: 2, qty: "1" }]);
  assert.equal(r.json.ok, false);                                    // без причини — ні
  assert.ok(r.json.errors.comment);
  r = await doc("writeoff", [{ id: 2, qty: "5" }], { comment: "Бій" });
  assert.match(r.json.error, /на складі лише 2/);
  r = await doc("writeoff", [{ id: 2, qty: "1" }], { comment: "Бій" });
  assert.equal(r.json.ok, true, r.json.error);
  r = await doc("inventory", [{ id: 1, qty: "7" }]);
  assert.equal(r.json.ok, true, r.json.error);
  r = await call(engine, "GET", "/api/stores/1/products/rows");
  assert.deepEqual(r.json.rows.map((x) => [x.id, x.qty]), [[1, "7"], [2, "1"]]);
  r = await call(engine, "GET", "/api/stores/1/stock?kind=income");
  assert.equal(r.json.docs.length, 1);
  assert.equal(r.json.docs[0].total, "480,00 ₴");
  r = await call(engine, "GET", `/api/stores/1/stock/${r.json.docs[0].id}`);
  assert.equal(r.json.doc.lines[0].after, "8");
  assert.equal(r.json.doc.lines[0].diff, "+3");
  assert.deepEqual(q().ops.map((o) => [o.kind, o.body.kind]), [["stock", "income"], ["stock", "writeoff"], ["stock", "inventory"]]);
});

test("фіскальний чек без зв'язку: «Початок офлайн сесії», номери, контрольні числа, геш, схема ДПС", async () => {
  const { engine, q } = manager({ fiscal: true });
  let r = await call(engine, "POST", "/api/stores/1/sell", { payment: "cash", items: [{ id: 2, qty: 1 }], cash_given: "100" });
  assert.equal(r.json.ok, true, r.json.error);
  r = await call(engine, "POST", "/api/stores/1/sell", { payment: "card", items: [{ id: 1, qty: 1 }] });
  assert.equal(r.json.ok, true, r.json.error);
  const [a, b] = q().ops;
  assert.deepEqual(a.fiscal.docs.map((d) => [d.kind, d.local_num]), [["offline_begin", 41], ["sale", 42]]);
  assert.deepEqual(b.fiscal.docs.map((d) => [d.kind, d.local_num]), [["sale", 43]]);
  const docs = [...a.fiscal.docs, ...b.fiscal.docs];
  const text = (d) => iconv.decode(Buffer.from(d.xml, "base64"), "win1251");
  let prev = null;
  docs.forEach((d, i) => {
    const x = text(d), num = i + 1;
    assert.equal(d.fiscal_num.split(".").slice(0, 2).join("."), `179625192271939.${num}`);
    assert.match(x, new RegExp(`<ORDERTAXNUM>${d.fiscal_num.replace(/\./g, "\\.")}</ORDERTAXNUM><OFFLINE>true</OFFLINE>`));
    // PREVDOCHASH — з 3-го документа сесії: SHA-256 байтів попереднього документа
    if (num > 2) assert.match(x, new RegExp(`<PREVDOCHASH>${prev}</PREVDOCHASH>`)); else assert.doesNotMatch(x, /PREVDOCHASH/);
    const get = (t) => new RegExp(`<${t}>([^<]*)</${t}>`).exec(x)?.[1];
    const sum = /<CHECKTOTAL><SUM>([^<]*)<\/SUM>/.exec(x)?.[1] || null;
    const ctrl = controlNumber(controlString({ seed: "123456789", date: get("ORDERDATE"), time: get("ORDERTIME"), orderNum: get("ORDERNUM"),
      registerNum: "4000000001", deskNum: "1", sum, prevHash: num > 2 ? prev : null }));
    assert.equal(d.fiscal_num.split(".")[2], String(ctrl));
    assert.ok(Buffer.from(d.signed, "base64").toString("latin1").startsWith("SIGNED:"));
    prev = crypto.createHash("sha256").update(Buffer.from(d.xml, "base64")).digest("hex");
  });
  for (const d of docs) await validate(text(d).slice(text(d).indexOf("<CHECK")));
  assert.equal(q().chain.next_local_num, 44);
  assert.equal(q().chain.session.next, 4);
  // чек — фіскальний офлайн: номер ДПС, «Режим роботи: офлайн», QR
  const rc = await call(engine, "GET", `/api/stores/1/receipts/o-${b.uid}`);
  assert.match(rc.json.html, /Режим роботи: офлайн/);
  assert.match(rc.json.html, /ФІСКАЛЬНИЙ ЧЕК/);
  assert.match(rc.json.html, /<svg/);
  assert.equal(rc.json.number, b.fiscal.docs[0].fiscal_num);
});

test("фіскальний чек без зв'язку неможливий: немає зміни, зміна вчорашня, немає ключа", () => {
  const chain = chainFrom(lease);
  assert.match(whyNot({ ...lease, shift: null }, chain, {}), /Зміну ПРРО не відкрито/);
  assert.match(whyNot({ ...lease, shift: { ...lease.shift, day: "2020-01-01" } }, chain, {}), /не сьогодні/);
  assert.match(whyNot(lease, chain, null), /ключа/);
  assert.equal(whyNot(lease, chain, {}), null);
});
