/**
 * Швидка копія великих колекцій на пристрої — ПАЧКАМИ, лише для запуску (власник 2026-12-15: «Да, делай»).
 *
 * Навіщо: lib/device-storage тримає кожен товар окремим записом сховища `rows` — так зміна одного товару пише на диск лише
 * його. Але запуск читає ВСІ записи, а 30 000 дрібних записів браузер віддає понад секунду. Ті самі дані пачками по
 * 500 — за третину секунди.
 *
 * ГОЛОВНЕ — `rows`: повне й правильне завжди, як і було. Пачки — лише копія в `kv`, і її будь-коли можна викинути. Тому вкладка зі старою
 * версією програми й відкат сайту працюють як раніше. Версію бази НЕ піднімаємо: стара відкрита вкладка заблокувала б
 * оновлення, і програма стартувала б без даних.
 *
 * У `kv` (ключі з «~» — після всіх звичайних):
 *   ~packs                     → { v, keys: { ключ: { parts, count } } } — пише лише той, хто складає;
 *   ~stamp                     → відбиток стану синхронізації (нижче) — з кожним записом;
 *   ~part|<ключ>|<номер>       → { ids, pos, json } — до 500 записів;
 *   ~delta|<ключ>|<id>         → { pos, json } — змінене й нове після того, як склали пачки.
 * Щось видалили — пачки цього ключа геть одразу: видаленого (вийшли з акаунта, забрали доступ) на диску лишатись не має.
 * Порожня колекція в копії не буває: «пачок немає» завжди означає «читати `rows`».
 * Кожен запис програми в `rows` тією ж транзакцією дописує зміни й у копію (writePacks) — розійтись вони не можуть. Дописує
 * НАОСЛІП, нічого не читаючи: читання — це ще один обмін з базою, і запис за мить до закриття сторінки не встигав (2 з 40).
 * Тому зміни пишемо, навіть коли пачок ще немає: інша вкладка могла щойно їх скласти.
 *
 * Чи не змінив дані хтось, хто про пачки не знає (стара версія): stamp — відбиток стану синхронізації (курсори, черга дій),
 * lib/device-storage syncStamp. Стара версія змінює записи лише разом із чергою або курсором — відбиток не збігся, і
 * програма читає `rows`. Встигла і відправити чергу, і закритись до нового курсора — ті самі записи сервер надішле знову (pull після курсора).
 */

const HEAD = '~packs'
const STAMP = '~stamp'
/** Версія копії: іде й у повідомленнях іншим вкладкам, і у відбитку — вкладка з іншою версією копію робить непридатною, а не псує. */
export const VERSION = 2 // 1 — пробна, з позначками «видалено»; на сайті не була
const PART_ROWS = 500
const PART_CHARS = 2_000_000 // зміни з чеками — сотні КБ кожна: пачка не більша за це
// складаючи пачки, за раз читаємо близько 500 КБ (товарів — сотні, змін з чеками — кілька): екран не має завмирати
const READ_CHARS = 500_000
const READ_MAX = 500
/** Колекції, що ростуть тисячами записів; решту читати окремо — миті. */
const PACKED = new Set(['ebox.mock.products', 'ebox.mock.stockDocs', 'ebox.mock.shiftsHistory', 'ebox.mock.customers', 'ebox.mock.supplierMoney'])
const MAX_CHANGE = 500 // змінилось більше за раз — пачки ключа викидаємо
const REPACK_DELTAS = 250 // стільки окремих змін накопичилось — складаємо заново

const partPrefix = (key) => `~part|${key}|`
const deltaPrefix = (key) => `~delta|${key}|`
const startsWith = (prefix) => IDBKeyRange.bound(prefix, `${prefix}￿`)
/** Звичайні значення `kv` — без пачок. */
export const plainRange = () => IDBKeyRange.upperBound('~', true)
export const rowRange = (key) => IDBKeyRange.bound([key, ''], [key, '￿'])

export const done = (request) =>
  new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })

/** Опис копії або null (немає чи від іншої версії). */
export async function readHead(kv) {
  const [head, stamp] = await Promise.all([done(kv.get(HEAD)), done(kv.get(STAMP))])
  return head?.v === VERSION && head.keys ? { keys: head.keys, stamp } : null
}
const stampOf = (stamp) => `${VERSION}:${stamp}`
export const sameStamp = (head, stamp) => head.stamp === stampOf(stamp)

/**
 * Записи ключа з копії: Map(id → { pos, json }); інакше читати `rows`: undefined — пачок ключа немає (викинули після великої
 * зміни, складемо знову), null — копія зіпсована.
 */
export async function readPack(kv, key, info) {
  const prefix = deltaPrefix(key)
  const [parts, deltaKeys, deltas] = await Promise.all([
    done(kv.getAll(startsWith(partPrefix(key)))),
    done(kv.getAllKeys(startsWith(prefix))),
    done(kv.getAll(startsWith(prefix))),
  ])
  if (!parts.length || parts.length !== info.parts) return undefined
  const rows = new Map()
  for (const part of parts) {
    const { ids, pos, json } = part
    if (!ids || ids.length !== pos?.length || ids.length !== json?.length) return null
    for (let i = 0; i < ids.length; i++) rows.set(ids[i], { pos: pos[i], json: json[i] })
  }
  if (rows.size !== info.count) return null
  let fresh = false
  for (let i = 0; i < deltas.length; i++) {
    if (typeof deltas[i]?.json !== 'string') return null
    const id = deltaKeys[i].slice(prefix.length)
    fresh ||= !rows.has(id)
    rows.set(id, deltas[i])
  }
  // порядок — як віддає `rows` (за id): дві вкладки могли додати записи на те саме місце, і їхній порядок має бути той самий
  return fresh ? new Map([...rows].sort((a, b) => (a[0] < b[0] ? -1 : 1))) : rows
}

function dropKey(kv, key) {
  kv.delete(startsWith(partPrefix(key)))
  kv.delete(startsWith(deltaPrefix(key)))
}

/** Викинути всю копію (та сама транзакція, що й tx). */
export function dropPacks(kv) {
  kv.delete(HEAD)
  kv.delete(STAMP)
  kv.delete(startsWith('~part|'))
  kv.delete(startsWith('~delta|'))
}

/**
 * Ті самі зміни, що транзакція щойно записала в `rows`, — і в копію, наосліп. Змінено цілком, забагато чи щось
 * видалено — пачки ключа геть (опис лишається, та без пачок його не візьмуть). stamp — відбиток стану, який ця транзакція
 * залишає на диску. → true — щось викинуто, варто скласти знову.
 */
export function writePacks(kv, batch, stamp) {
  let dropped = false
  for (const [key, change] of batch) {
    if (!PACKED.has(key)) continue
    if (!change.puts || change.dels.size || change.puts.size > MAX_CHANGE) {
      dropKey(kv, key)
      dropped = true
      continue
    }
    for (const [id, row] of change.puts) kv.put(row, deltaPrefix(key) + id)
  }
  kv.put(stampOf(stamp), STAMP)
  return dropped
}

/** Ключі, копію яких варто скласти: її немає, вона неповна або окремих змін уже багато. keys — непорожні позаписні ключі. */
export async function keysToPack(kv, keys) {
  const head = await readHead(kv)
  const wanted = await Promise.all(
    keys
      .filter((key) => PACKED.has(key))
      .map(async (key) => {
        const [parts, deltas] = await Promise.all([done(kv.count(startsWith(partPrefix(key)))), done(kv.count(startsWith(deltaPrefix(key))))])
        return parts !== head?.keys[key]?.parts || deltas > REPACK_DELTAS ? key : null
      })
  )
  return wanted.filter(Boolean)
}

/**
 * Скласти копію одного ключа з того, що зараз у `rows`, — однією транзакцією (tx на kv і rows, readwrite): поки вона йде, ніхто
 * нічого не змінить, а обірветься — лишиться те, що було.
 */
export async function buildPack(tx, key, stamp) {
  const kv = tx.objectStore('kv')
  const store = tx.objectStore('rows')
  const [meta, head] = await Promise.all([done(kv.get(key)), done(kv.get(HEAD))])
  if (meta?.rows !== true) return
  dropKey(kv, key)
  let parts = 0
  let count = 0
  let part = { ids: [], pos: [], json: [] }
  let chars = 0
  const save = () => {
    if (!part.ids.length) return
    kv.put(part, partPrefix(key) + String(parts++).padStart(6, '0'))
    part = { ids: [], pos: [], json: [] }
    chars = 0
  }
  let range = rowRange(key)
  let take = 5
  let total = 0
  for (;;) {
    const [ids, rows] = await Promise.all([done(store.getAllKeys(range, take)), done(store.getAll(range, take))])
    for (let i = 0; i < ids.length; i++) {
      part.ids.push(ids[i][1])
      part.pos.push(rows[i].pos)
      part.json.push(rows[i].json)
      chars += rows[i].json.length
      total += rows[i].json.length
      count++
      if (part.ids.length >= PART_ROWS || chars >= PART_CHARS) save()
    }
    if (ids.length < take) break
    take = Math.min(READ_MAX, Math.max(1, Math.floor((READ_CHARS * count) / (total || 1))))
    range = IDBKeyRange.bound(ids[ids.length - 1], [key, '￿'], true)
  }
  save()
  // копія від іншої версії — її опис не продовжуємо
  const keys = head?.v === VERSION ? { ...head.keys } : {}
  if (count) keys[key] = { parts, count }
  else delete keys[key]
  kv.put({ v: VERSION, keys }, HEAD)
  kv.put(stampOf(stamp), STAMP)
}

/* ---------- відбиток стану синхронізації ---------- */

/** Короткий відбиток рядка (53 біти, cyrb53) — для порівняння, не для захисту. */
export function hashText(text) {
  let a = 0xdeadbeef
  let b = 0x41c6ce57
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i)
    a = Math.imul(a ^ c, 2654435761)
    b = Math.imul(b ^ c, 1597334677)
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909)
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909)
  return 4294967296 * (2097151 & b) + (a >>> 0)
}

const rowHash = new WeakMap()
/** Відбиток позаписного ключа — не залежить від порядку; рядок кожного запису рахуємо раз. */
export function hashRows(rows) {
  let sum = 0
  for (const [id, row] of rows) {
    let h = rowHash.get(row)
    if (h === undefined) {
      h = hashText(`${id}|${row.json}`)
      rowHash.set(row, h)
    }
    sum = (sum + h) % 9007199254740881
  }
  return `${rows.size}:${sum}`
}
