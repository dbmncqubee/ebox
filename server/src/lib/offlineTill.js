// Каса, що видає фіскальні чеки без зв'язку (офлайн-режим ПРРО: одна на ПРРО — номери офлайн-сесії йдуть одним ланцюжком).
// Вимкнути її не можна: без зв'язку з ДПС закон дозволяє й вимагає видавати фіскальні чеки в офлайн-режимі, а не нефіскальні.
// Це каса, де відкрито зміну (її записує відкриття зміни); якщо ще не записано — перша каса (ПК з програмою EBox) магазину.
import { db } from "../db.js";

export async function offlineTillId(cfg, storeId, trx = db) {
  if (cfg?.offline_ws_id) return cfg.offline_ws_id;
  const w = await trx("workstations").where({ store_id: storeId }).orderBy("id").first("id");
  return w?.id || null;
}
