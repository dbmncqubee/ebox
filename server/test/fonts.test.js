// Шрифти друку (shared/fonts.js): етикетка й чек — шрифт зі списку, на сторінці друку — посилання на Google Fonts
import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizeLabel, normalizeReceipt, renderLabel, renderReceipt, defaultLabel, SAMPLE_RECEIPT } from "../../shared/print.js";
import { FONTS, fontCssUrl, fontLink, fontStack } from "../../shared/fonts.js";

test("шрифти: список, адреси Google Fonts, запасні", () => {
  assert.ok(FONTS.some((f) => f.name === "Arial" && f.system), "Arial — системний");
  assert.equal(fontCssUrl("Arial"), "", "системний — нічого не вантажимо");
  assert.match(fontCssUrl("PT Sans"), /family=PT\+Sans:wght@400;700/, "PT Sans — лише 400 і 700");
  assert.match(fontLink("Montserrat"), /display=block/, "для друку — display=block");
  assert.equal(fontStack("Lora"), "'Lora', Georgia, 'Times New Roman', serif");
  assert.equal(fontStack("Comic Sans MS"), "Arial, Helvetica, sans-serif", "невідомий — Arial");
});

test("етикетка: шрифт шаблону — у HTML; невідомий — Arial", () => {
  assert.equal(normalizeLabel({ ...defaultLabel(), font: "Papyrus" }).font, "Arial");
  const tpl = normalizeLabel({ ...defaultLabel(), font: "Roboto" });
  assert.equal(tpl.font, "Roboto");
  assert.match(renderLabel(tpl, { name: "Кава", price: "10", sku: "2000000000017" }), /font-family:'Roboto'/);
  assert.doesNotMatch(renderLabel(defaultLabel(), { name: "Кава", price: "10" }), /font-family:/, "Arial — як і було, з CSS");
});

test("чек: шрифт (family) окремо від розміру (font); Google — посиланням у самому чеку", () => {
  const tpl = normalizeReceipt({ family: "IBM Plex Sans", font: 12 });
  assert.deepEqual([tpl.family, tpl.font], ["IBM Plex Sans", 12]);
  const html = renderReceipt(SAMPLE_RECEIPT, tpl);
  assert.match(html, /<link rel="stylesheet" href="https:\/\/fonts\.googleapis\.com\/css2\?family=IBM\+Plex\+Sans/);
  assert.match(html, /font:12px\/1\.35 'IBM Plex Sans'/);
  assert.doesNotMatch(renderReceipt(SAMPLE_RECEIPT), /<link/, "Arial — без посилання");
  assert.equal(normalizeReceipt({ family: "Nope" }).family, "Arial");
});
