// Лічильник змін каталогу мережі — для миттєвого оновлення власних сайтів (публічне API: GET /api/v1/changes).
// Будь-яка успішна зміна в кабінеті магазину (товар, ціна, залишок, категорія, продаж, документ запасів, замовлення),
// резерв замовлень Prom / Rozetka і замовлення з сайту збільшують версію мережі; сайт тримає «довгий» запит
// і отримує відповідь одразу після зміни. Версія живе в пам'яті сервера: після перезапуску вона інша — сайт просто
// оновить каталог ще раз.
import { EventEmitter } from "node:events";
import { db } from "../db.js";

const versions = new Map();          // network_id → лічильник
const bus = new EventEmitter();
bus.setMaxListeners(0);
const BOOT = Date.now().toString(36);

export const version = (networkId) => `${BOOT}.${versions.get(networkId) || 0}`;

export function bump(networkId) {
  if (!networkId) return;
  versions.set(networkId, (versions.get(networkId) || 0) + 1);
  bus.emit(`n${networkId}`);
}

// Зміна в магазині → його мережа (кеш: магазин не переходить в іншу мережу)
const netOf = new Map();
export async function bumpStore(storeId) {
  if (!Number.isInteger(storeId) || storeId <= 0) return;
  if (!netOf.has(storeId)) netOf.set(storeId, (await db("stores").where({ id: storeId }).first("network_id"))?.network_id || null);
  bump(netOf.get(storeId));
}

// Чекає зміни після версії since (не довше ms); повертає поточну версію
// Довгі запити сторінок (замовлення, спільний документ складу) — не довше LONG_POLL_MS: програма для ПК до 1.0.52 вважала
// запит до /api/ довший за 15 с обривом зв'язку й щоразу перемикалась у «без зв'язку»
export const LONG_POLL_MS = 12000;
export function waitChange(networkId, since, ms) {
  const now = version(networkId);
  if (since !== now) return Promise.resolve(now);
  return new Promise((resolve) => {
    const ev = `n${networkId}`;
    const done = () => { clearTimeout(timer); bus.off(ev, done); resolve(version(networkId)); };
    const timer = setTimeout(done, ms);
    bus.on(ev, done);
  });
}
