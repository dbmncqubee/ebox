// Тарифи: ціни за періоди, «Бізнес» з кількістю магазинів, ліміти й можливості тарифу
import { test } from "node:test";
import assert from "node:assert/strict";
import { PLANS, PERIODS, totalPrice, priceTable, businessStores, monthlyPrice } from "../../shared/data.js";

const plan = (id) => PLANS.find((p) => p.id === id);

test("три тарифи й знижки за період", () => {
  assert.deepEqual(PLANS.map((p) => p.id), ["start", "pro", "business"]);
  assert.deepEqual(PERIODS, { 1: 0, 3: 5, 6: 10, 12: 15 });
  assert.equal(plan("start").price, 249);
  assert.equal(plan("pro").price, 449);
  assert.deepEqual(plan("start").limits, { stores: 1, members: 2, features: [] });
  assert.ok(plan("pro").limits.features.includes("online"));
  assert.equal(totalPrice(plan("start"), 12), Math.round(249 * 12 * 0.85));
  assert.equal(priceTable(plan("pro"))["3"].total, Math.round(449 * 3 * 0.95));
});

test("«Бізнес»: ціна за кожен магазин, від 4 до 50", () => {
  const b = plan("business");
  assert.equal(businessStores(1), 4);
  assert.equal(businessStores(80), 50);
  assert.equal(monthlyPrice(b, 7), 7 * 129);
  assert.equal(totalPrice(b, 6, 10), Math.round(10 * 129 * 6 * 0.9));
  assert.equal(priceTable(b, 5)["1"].total, 5 * 129);
});

test("ліміти підписки: «Бізнес» — стільки магазинів, скільки оплачено", async () => {
  const { limits } = await import("../src/services/billing/access.js");
  assert.equal(limits({ plan_id: "business", stores: 9, status: "active" }).stores, 9);
  assert.equal(limits({ plan_id: "business", stores: null, status: "active" }).stores, 4);
  assert.deepEqual(limits({ plan_id: "start", status: "active" }).features, []);
  assert.equal(limits({ plan_id: "pro", status: "active" }).members, 10);
});

test("безкоштовно — лише «Старт»: пробний період має ліміти «Старту»", async () => {
  const { limits } = await import("../src/services/billing/access.js");
  const trial = limits({ plan_id: "start", status: "trial" });
  assert.deepEqual(trial, { stores: 1, members: 2, features: [] });
  assert.deepEqual(limits({ plan_id: "pro", status: "trial" }), trial, "пробний — завжди «Старт», хоч би що записано");
  assert.deepEqual(limits(null), trial);
});
