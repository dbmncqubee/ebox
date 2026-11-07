// Перенесення з інших програм: таблиці, як їх вивантажують BAS, Checkbox, Вчасно.Каса, Торгсофт, Poster, Cashalot, Prom.
// Кожна — у своєму форматі (xlsx, старий xls, CSV у Windows-1251, ODS) і зі своїми назвами колонок; перевіряємо,
// що EBox сам знаходить заголовки, зіставляє колонки й правильно читає значення.
import test from "node:test";
import assert from "node:assert/strict";
import ExcelJS from "exceljs";
import * as XLS from "@e965/xlsx";
import iconv from "iconv-lite";
import { readTable, detect, extract, isGtin } from "../src/lib/migrate.js";

const xlsx = async (rows) => { const wb = new ExcelJS.Workbook(); wb.addWorksheet("Товари").addRows(rows); return Buffer.from(await wb.xlsx.writeBuffer()); };
const sheetjs = (rows, bookType) => { const wb = XLS.utils.book_new(); XLS.utils.book_append_sheet(wb, XLS.utils.aoa_to_sheet(rows), "Аркуш1"); return XLS.write(wb, { type: "buffer", bookType }); };
const csv1251 = (rows) => iconv.encode(rows.map((r) => r.join(";")).join("\r\n"), "win1251");

async function parse(buf, name, kind = "products") {
  const read = await readTable(buf, name);
  assert.ok(!read.error, read.error);
  const rows = read.sheets[0].rows;
  const { header, map } = detect(rows, kind);
  const ex = extract(rows, header, map, kind);
  return { header, map, items: ex.items, errors: ex.errors, head: rows[header] };
}
// які поля на які заголовки потрапили
const fields = ({ map, head }) => Object.fromEntries(Object.entries(map).map(([f, c]) => [f, head[c]]));

test("Checkbox: штрихкод у колонці «Код», ваговий товар", async () => {
  const r = await parse(await xlsx([
    ["Код", "Назва", "Ціна", "УКТЗЕД", "Податкові ставки", "Ваговий"],
    ["4820000000017", "Кава зернова 1 кг", 589.9, "0901 21 00 00", "А", "Ні"],
    ["4820000000024", "Цукор", 42.5, "", "А", "Так"],
    ["4820000000031", "Вода 0,5", 18, "", "А", ""],
  ]), "checkbox-goods.xlsx");
  assert.deepEqual(fields(r), { name: "Назва", sale_price: "Ціна", uktzed: "УКТЗЕД", weighed: "Ваговий", barcode: "Код" });
  assert.deepEqual(r.items.map((i) => [i.sku, i.name, i.sale_price, i.unit]), [
    ["4820000000017", "Кава зернова 1 кг", 589.9, "pcs"], ["4820000000024", "Цукор", 42.5, "kg"], ["4820000000031", "Вода 0,5", 18, "pcs"]]);
});

test("Вчасно.Каса: експорт каталогу", async () => {
  const r = await parse(await xlsx([
    ["ID товару", "Назва товару", "Ціна товару", "Податкова група", "Категорія", "Артикул", "Штрихкод", "Код УКТЗЕД", "Опис"],
    [1501, "Хліб білий", "32,50", "Без ПДВ", "Хліб", "HB-1", "4820000000048", "", "Нарізний"],
  ]), "vchasno.xlsx");
  assert.deepEqual(fields(r), { code: "ID товару", name: "Назва товару", sale_price: "Ціна товару", article: "Артикул", barcode: "Штрихкод",
    uktzed: "Код УКТЗЕД", description: "Опис", category: "Категорія" });
  assert.equal(r.items[0].sale_price, 32.5);
  assert.equal(r.items[0].category, "Хліб");
  // артикул — у «Код товару» EBox, код іншої програми — в опис
  assert.match(r.items[0].description, /Нарізний\nКод: 1501/);
  assert.equal(r.items[0].own_code, "HB-1");
});

test("Торгсофт: старий Excel (.xls)", async () => {
  const r = await parse(sheetjs([
    ["Звіт: Залишки товарів"], [],
    ["Найменування", "Артикул", "Модель", "Штрих-код", "Кількість", "Ціна роздрібна", "Ціна закупівлі", "Од. виміру", "Опис"],
    ["Кросівки Nike", "NK-42", "Air", 4820000000055, 3, 2499, 1600, "пар", "Розмір 42"],
    ["Шкарпетки", "SK-1", "", 4820000000062, 12, 99, 45, "шт", ""],
  ], "biff8"), "torgsoft.xls");
  assert.equal(r.header, 2);
  assert.deepEqual(fields(r), { name: "Найменування", article: "Артикул", barcode: "Штрих-код", quantity: "Кількість", sale_price: "Ціна роздрібна",
    purchase_price: "Ціна закупівлі", unit: "Од. виміру", description: "Опис" });
  assert.deepEqual(r.items.map((i) => [i.sku, i.unit, i.sale_price, i.purchase_price, i.stock[0].qty]),
    [["4820000000055", "pair", 2499, 1600, 3], ["4820000000062", "pcs", 99, 45, 12]]);
});

test("Poster: ваговий продукт, собівартість, CSV у Windows-1251", async () => {
  const r = await parse(csv1251([
    ["Назва", "Категорія", "Цех", "Штрихкод", "Тип", "Ціна", "Собівартість", "Ваговий продукт"],
    ["Сир твердий", "Сири", "Бар", "", "Товар", "389,00", "250,00", "Так"],
    ["Лимонад", "Напої", "Бар", "4820000000079", "Товар", "45", "18", "Ні"],
  ]), "poster.csv");
  assert.deepEqual(fields(r), { name: "Назва", barcode: "Штрихкод", sale_price: "Ціна", purchase_price: "Собівартість", weighed: "Ваговий продукт", category: "Категорія" });
  assert.deepEqual(r.items.map((i) => i.category), ["Сири", "Напої"]);
  assert.deepEqual(r.items.map((i) => [i.name, i.unit, i.sale_price, i.purchase_price]), [["Сир твердий", "kg", 389, 250], ["Лимонад", "pcs", 45, 18]]);
});

test("Cashalot / ПРРО: ціна продажу й придбання, одиниця, група", async () => {
  const r = await parse(sheetjs([
    ["Тип", "Група", "Артикул", "Найменування", "Ціна продажу", "Одиниця виміру", "Літера", "Ставка ПДВ", "Ціна придбання", "УКТЗЕД"],
    [1, "Напої", "A-7", "Сік яблучний 1 л", 54.9, "шт", "А", 20, 31.2, "2009 79 30 00"],
  ], "xlsx"), "cashalot.xlsx");
  assert.deepEqual(fields(r), { article: "Артикул", name: "Найменування", sale_price: "Ціна продажу", unit: "Одиниця виміру",
    purchase_price: "Ціна придбання", uktzed: "УКТЗЕД", category: "Група" });
  assert.equal(r.items[0].category, "Напої");
  assert.equal(r.items[0].uktzed, "2009793000");
});

test("Prom / Хорошоп: «Назва_позиції», валюта, «Наявність» +/-", async () => {
  const r = await parse(await xlsx([
    ["Код_товару", "Назва_позиції", "Назва_позиції_укр", "Ціна", "Валюта", "Одиниця_виміру", "Опис_укр", "Наявність", "Назва_групи"],
    ["MT-01", "Мотокоса", "Мотокоса бензинова", 120, "USD", "шт.", "Потужна", "+", "Садова техніка"],
    ["MT-02", "Тример", "Тример електричний", 2100, "UAH", "шт.", "", "-", "Садова техніка"],
  ]), "prom.xlsx");
  assert.equal(fields(r).name, "Назва_позиції_укр");
  assert.equal(fields(r).currency, "Валюта");
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.items.map((i) => [i.name, i.sale_price, i.sale_currency, i.stock.length]),
    [["Мотокоса бензинова", 120, "USD", 0], ["Тример електричний", 2100, "UAH", 0]]);
});

test("ODS і таблиця без зайвого: назва, ціна, кількість", async () => {
  const r = await parse(sheetjs([["Найменування", "Ціна", "Кількість", "Одиниця"], ["Батарейка АА", 25, 40, "шт"]], "ods"), "ekasa.ods");
  assert.deepEqual(r.items.map((i) => [i.name, i.sale_price, i.stock[0].qty, i.unit]), [["Батарейка АА", 25, 40, "pcs"]]);
});

test("клієнти з Poster: «Ім'я» з повним ПІБ, бонуси, картка", async () => {
  const r = await parse(await xlsx([
    ["Ім'я", "Телефон", "Email", "Бонуси", "Номер картки", "Група"],
    ["Шевченко Тарас Григорович", "+380671234567", "t@example.com", 56.1, "2900000001", "Постійні"],
  ]), "poster-clients.xlsx", "customers");
  assert.deepEqual(r.items.map((c) => [c.last_name, c.first_name, c.middle_name, c.phone, c.bonus_balance]),
    [["Шевченко", "Тарас", "Григорович", "0671234567", 56.1]]);
});

test("контрольна цифра штрихкоду", () => {
  assert.ok(isGtin("4820000000017") && isGtin(4820000000017) && isGtin("96385074"));
  assert.ok(!isGtin("4820000000018") && !isGtin("12345") && !isGtin("A820000000017"));
});
