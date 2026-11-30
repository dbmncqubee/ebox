/**
 * Швидкість на великих даних (рішення власника 2026-11-29: «20 000+ товарів — усе миттєво»).
 *
 * Модулі даних пишуть колекцію одним рядком JSON у localStorage (великі ключі — IndexedDB, lib/device-storage), а
 * lib/sync.js ловить цей запис і рахує різницю «було → стало». Щоб той самий рядок на мегабайти не розбирали заново
 * (той, хто записав, sync і знімок товарів), тут пам’ятаємо, що цей рядок — це ось це значення:
 *   rememberParsed(key, raw, value) — після запису чи розбору; parsedOf(key, raw) — значення, якщо raw той самий рядок.
 * Значення спільне: його НЕ змінюють на місці (кожна зміна запису — новий об’єкт, нова колекція — новий масив).
 *
 * stringifyList(list) — те саме, що JSON.stringify(list), але рядок кожного запису кешовано за об’єктом: після зміни
 * одного товару з 20 000 серіалізуємо лише його, а весь масив — склеюванням готових рядків.
 * Лише для записів, які ніхто не змінює на місці (товари).
 */

const parsed = new Map() // ключ → { raw, value }

export function rememberParsed(key, raw, value) {
  if (typeof raw === 'string') parsed.set(key, { raw, value })
  else parsed.delete(key)
}

/** Розібране значення рядка raw ключа key або undefined (рядок інший — розбирати самому). */
export function parsedOf(key, raw) {
  const hit = parsed.get(key)
  return hit && typeof raw === 'string' && hit.raw === raw ? hit.value : undefined
}

const jsonCache = new WeakMap()

/** JSON одного запису (кеш за об’єктом). */
export function jsonOf(record) {
  if (record === null || typeof record !== 'object') return JSON.stringify(record) ?? 'null'
  let json = jsonCache.get(record)
  if (json === undefined) {
    json = JSON.stringify(record)
    jsonCache.set(record, json)
  }
  return json
}

/** JSON.stringify(list) з готових рядків записів. */
export function stringifyList(list) {
  const parts = new Array(list.length)
  for (let i = 0; i < list.length; i++) parts[i] = jsonOf(list[i])
  return `[${parts.join(',')}]`
}
