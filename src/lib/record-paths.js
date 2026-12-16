/**
 * Що саме змінено ВСЕРЕДИНІ поля запису (аудит 2026-12-13): пристрій, який давно не оновлювався, надсилав «права працівників» чи
 * «каси ДПС» цілим полем — і затирав те, що тим часом змінили з іншого пристрою чи сам сервер. Тепер разом із полями йдуть шляхи
 * змін, і сервер змінює лише їх: ['staffAccess', '<людина>', 'allowUntil'], ['prro', 'units', '#<ГО>', 'storeId'].
 *
 * Частина шляху — ключ об’єкта або '#<id>' елемента списку, де в кожного елемента свій id. Решта (прості значення, списки без id)
 * міняється цілком. Пристрій: diffPaths → шляхи, joinPaths → шляхи двох змін разом; сервер (server/sync.js): applyPaths.
 */
const MAX_DEPTH = 4
export const MAX_PATHS = 200
const BAD = new Set(['__proto__', 'constructor', 'prototype'])

const isPlain = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v)
const same = (a, b) => a === b || JSON.stringify(a) === JSON.stringify(b)

/** Список, де в кожного елемента свій id (магазини, каси, господарські одиниці) → Map id → елемент, інакше null. */
function byId(list) {
  if (!Array.isArray(list)) return null
  const map = new Map()
  for (const item of list) {
    if (!isPlain(item) || (typeof item.id !== 'string' && typeof item.id !== 'number') || map.has(String(item.id))) return null
    map.set(String(item.id), item)
  }
  return map
}

/** Спільні елементи стоять у тому самому порядку (переставили місцями — список міняється цілком). */
function sameOrder(a, b) {
  const left = [...a.keys()].filter((id) => b.has(id))
  const right = [...b.keys()].filter((id) => a.has(id))
  return left.every((id, i) => id === right[i])
}

function walk(old, next, path, out) {
  if (same(old, next)) return
  if (path.length < MAX_DEPTH) {
    if (isPlain(old) && isPlain(next)) {
      for (const key of new Set([...Object.keys(old), ...Object.keys(next)])) walk(old[key], next[key], [...path, key], out)
      return
    }
    const a = byId(old)
    const b = byId(next)
    if (a && b && sameOrder(a, b)) {
      for (const id of new Set([...a.keys(), ...b.keys()])) walk(a.get(id), b.get(id), [...path, `#${id}`], out)
      return
    }
  }
  out.push(path)
}

/** Шляхи змін між двома записами; забагато (чи нічого) — undefined: тоді поля йдуть цілком, як раніше. */
export function diffPaths(old, next, fields) {
  const out = []
  for (const field of fields) walk(old?.[field], next?.[field], [field], out)
  return out.length && out.length <= MAX_PATHS ? out : undefined
}

/** Дві зміни того самого запису в черзі: шляхи обох; шлях усередині вже зміненого цілком — зайвий. */
export function joinPaths(a, b) {
  if (!a || !b) return undefined
  const inside = (path, of) => of.length <= path.length && of.every((part, i) => part === path[i])
  const all = [...a]
  for (const path of b) if (!all.some((x) => inside(path, x))) all.push(path)
  const out = all.filter((path, i) => !all.some((x, j) => j !== i && x.length < path.length && inside(path, x)))
  return out.length <= MAX_PATHS ? out : undefined
}

/** Шляхи з пристрою правильні й стосуються лише заявлених полів? */
export function validPaths(paths, fields) {
  if (!Array.isArray(paths) || !paths.length || paths.length > MAX_PATHS) return false
  const known = new Set(fields)
  return paths.every(
    (path) => Array.isArray(path) && path.length > 0 && path.length <= MAX_DEPTH && known.has(path[0]) && path.every((p) => typeof p === 'string' && p.length > 0 && p.length <= 200 && !BAD.has(p))
  )
}

const MISSING = Symbol('немає')
const keyed = (part) => part.startsWith('#')
const step = (value, part) => {
  if (value === MISSING) return MISSING
  if (Array.isArray(value)) return keyed(part) ? (value.find((x) => String(x?.id) === part.slice(1)) ?? MISSING) : MISSING
  return isPlain(value) && Object.hasOwn(value, part) ? value[part] : MISSING
}

function put(target, path, value) {
  if (!path.length) return value
  const [part, ...rest] = path
  // список за id: замінити елемент, додати новий у кінець або прибрати
  if (Array.isArray(target) && keyed(part)) {
    const at = target.findIndex((x) => String(x?.id) === part.slice(1))
    // елемент тим часом прибрали — змінювати в ньому нічого (новий елемент приходить цілком)
    if (at < 0) return rest.length || value === MISSING ? target : [...target, value]
    const next = put(target[at], rest, value)
    return next === MISSING ? target.filter((_, i) => i !== at) : target.map((x, i) => (i === at ? next : x))
  }
  if (target !== MISSING && target != null && !isPlain(target)) return target
  // списку на сервері ще немає: перший елемент
  if (keyed(part) && !isPlain(target)) return rest.length || value === MISSING ? target : [value]
  // гілки на сервері ще немає: прибирати нічого, інакше — з порожньої
  if (value === MISSING && (target === MISSING || target == null || (rest.length && !Object.hasOwn(target, part)))) return target
  const base = isPlain(target) ? target : {}
  const next = put(Object.hasOwn(base, part) ? base[part] : MISSING, rest, value)
  const out = { ...base }
  if (next === MISSING) delete out[part]
  else out[part] = next
  return out
}

/** Запис сервера old, у якому змінено лише paths — значеннями з запису пристрою data. */
export function applyPaths(old, data, paths) {
  return paths.reduce((acc, path) => put(acc, path, path.reduce(step, data)), old)
}
