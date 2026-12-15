// Дані на пристрої: швидкий запуск пачками (src/lib/device-packs.js, device-storage.js). node scripts/device-packs-selftest.mjs
// Головне: що б не сталося — обірвана транзакція, дві вкладки, вкладка зі старою версією, зіпсована копія, нема місця, —
// програма під час запуску бачить РІВНО те, що лежить у головному сховищі `rows`.
// IndexedDB — своя маленька: транзакції по черзі, усе або нічого, «вимкнули живлення» — незавершене зникає.
import assert from 'node:assert/strict'
import path from 'node:path'
import vm from 'node:vm'
import { rolldown } from 'rolldown'

const SRC = path.resolve(import.meta.dirname, '../src')
const bundle = await rolldown({
  input: path.join(SRC, 'lib/device-storage.js'),
  plugins: [
    {
      name: 'alias',
      resolveId: (id) => (id === '@/lib/notices' ? '\0notices' : id.startsWith('@/') ? path.join(SRC, `${id.slice(2)}.js`) : null),
      load: (id) => (id === '\0notices' ? 'export const showNotice = (n) => globalThis.__notices.push(n)' : null),
    },
  ],
})
const { output } = await bundle.generate({ format: 'iife', name: 'DS', codeSplitting: false })
const CODE = new vm.Script(output[0].code)

/* ---------- маленька IndexedDB ---------- */

const cmp = (a, b) => {
  if (Array.isArray(a) !== Array.isArray(b)) return Array.isArray(a) ? 1 : -1
  if (!Array.isArray(a)) return a < b ? -1 : a > b ? 1 : 0
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    const c = cmp(a[i], b[i])
    if (c) return c
  }
  return a.length - b.length
}
class Range {
  constructor(lower, upper, lowerOpen = false, upperOpen = false) { Object.assign(this, { lower, upper, lowerOpen, upperOpen }) }
  static bound(...args) { return new Range(...args) }
  static upperBound(upper, open = false) { return new Range(undefined, upper, false, open) }
  has(key) {
    if (this.lower !== undefined) { const c = cmp(key, this.lower); if (c < 0 || (c === 0 && this.lowerOpen)) return false }
    if (this.upper !== undefined) { const c = cmp(key, this.upper); if (c > 0 || (c === 0 && this.upperOpen)) return false }
    return true
  }
}
const nap = () => new Promise((resolve) => setImmediate(resolve))
class Disk {
  stores = { kv: new Map(), rows: new Map() } // JSON ключа → [ключ, значення]
  tail = Promise.resolve()
  life = 0 // «вимкнули живлення» — нове життя: незавершені транзакції старого не записуються
  limit = Infinity // скільки байтів пачок уміщається
  rowsRead = 0
  failNext = 0
  aborted = 0
  badPart = false // пачки на диску не читаються
  crash() { this.life++; this.tail = Promise.resolve() }
  size() { let n = 0; for (const [key, v] of this.stores.kv.values()) if (String(key).startsWith('~')) n += JSON.stringify(v).length; return n }
  list(store, range, count = Infinity) {
    const all = [...store.values()].filter(([key]) => !range || (range instanceof Range ? range.has(key) : cmp(key, range) === 0)).sort((a, b) => cmp(a[0], b[0]))
    return all.slice(0, count)
  }
  transaction(names, mode) {
    const disk = this
    const life = this.life
    const queue = []
    let copy = null
    let aborted = false
    const tx = { error: null, abort: () => { aborted = true; disk.aborted++ } }
    const ask = (run) => { const request = {}; queue.push([request, run]); return request }
    const open = (name) => ({
      get: (key) => ask(() => structuredClone(copy[name].get(JSON.stringify(key))?.[1])),
      getAll: (range, count) => ask(() => { if (disk.badPart && String(range?.lower).startsWith('~part|')) throw Object.assign(new Error('не читається'), { read: true }); const list = disk.list(copy[name], range, count); if (name === 'rows') disk.rowsRead += list.length; return structuredClone(list.map((x) => x[1])) }),
      getAllKeys: (range, count) => ask(() => structuredClone(disk.list(copy[name], range, count).map((x) => x[0]))),
      count: (range) => ask(() => disk.list(copy[name], range).length),
      put: (value, key) => { assert.equal(mode, 'readwrite'); const saved = structuredClone([key, value]); return ask(() => void copy[name].set(JSON.stringify(key), saved)) },
      delete: (range) => ask(() => { for (const [key] of disk.list(copy[name], range)) copy[name].delete(JSON.stringify(key)) }),
    })
    tx.objectStore = (name) => { assert.ok(names.includes(name), `сховище ${name} не в транзакції`); return open(name) }
    this.tail = this.tail.then(async () => {
      copy = Object.fromEntries(Object.entries(disk.stores).map(([name, map]) => [name, mode === 'readwrite' ? new Map(map) : map]))
      await nap()
      while (queue.length) {
        if (disk.life !== life) return
        if (aborted) return void tx.onabort?.()
        const [request, run] = queue.shift()
        try {
          request.result = run()
        } catch (error) {
          if (!error.read) throw error
          request.error = tx.error = error
          request.onerror?.({ target: request })
          tx.onabort?.()
          return
        }
        request.onsuccess?.({ target: request })
        if (!queue.length) await nap()
      }
      if (disk.life !== life) return
      if (aborted) return void tx.onabort?.()
      if (mode === 'readwrite') {
        const before = disk.stores
        disk.stores = copy
        if (disk.failNext > 0 || disk.size() > disk.limit) {
          if (disk.failNext > 0) disk.failNext--
          disk.stores = before
          tx.error = Object.assign(new Error('немає місця'), { name: 'QuotaExceededError' })
          tx.onabort?.()
          return
        }
      }
      tx.oncomplete?.()
    })
    return tx
  }
}

/* ---------- вкладка ---------- */

const errors = []
class Tab {
  constructor(disk, tabs) {
    this.disk = disk
    this.tabs = tabs
    this.timers = []
    this.closed = false
    const tab = this
    class Storage {
      getItem() { return null }
      setItem() {}
      removeItem() {}
      key() { return null }
      get length() { return 0 }
    }
    const win = {
      Storage, localStorage: new Storage(), IDBKeyRange: Range, structuredClone, queueMicrotask, Promise,
      indexedDB: { open: () => { const request = {}; setImmediate(() => { request.result = { transaction: (n, m) => disk.transaction(n, m), close() {} }; request.onsuccess() }); return request } },
      StorageEvent: class { constructor(type, init) { Object.assign(this, { type }, init) } },
      BroadcastChannel: class { postMessage(data) { const copy = structuredClone(data); setImmediate(() => tabs.forEach((other) => other !== tab && !other.closed && other.channel?.onmessage?.({ data: copy }))) } constructor() { tab.channel = this } },
      navigator: { storage: {} }, document: { addEventListener() {} },
      addEventListener() {}, dispatchEvent() {},
      setTimeout: (run, ms) => { tab.timers.push([run, ms]); return tab.timers.length }, clearTimeout() {}, setInterval() {},
      console: { log() {}, warn: (...a) => errors.push(a), error: (...a) => errors.push(a) },
      __notices: [],
    }
    win.window = win
    win.globalThis = win
    this.win = vm.createContext(win)
    CODE.runInContext(this.win)
    tabs.add(this)
  }
  ready() { return this.win.DS.storageReady }
  get(key) { return this.win.localStorage.getItem(key) }
  set(key, value) { this.win.localStorage.setItem(key, value) }
  remove(key) { this.win.localStorage.removeItem(key) }
  fire(ms) { const ready = this.timers.filter((t) => t[1] === ms); this.timers = this.timers.filter((t) => t[1] !== ms); ready.forEach(([run]) => run()) }
  async pack() { this.fire(15_000); this.fire(1000); await settle(this.disk) }
  close() { this.closed = true; this.tabs.delete(this) }
}
/** Дочекатися, поки диск затихне. */
async function settle(disk) {
  for (let quiet = 0; quiet < 6; ) { const tail = disk.tail; await tail; await nap(); quiet = disk.tail === tail ? quiet + 1 : 0 }
}

/** Незалежне читання: що лежить у головному сховищі. */
function truth(disk) {
  const out = {}
  for (const [key, value] of disk.stores.kv.values()) {
    if (String(key).startsWith('~')) continue
    if (value?.rows !== true) { out[key] = value; continue }
    const rows = [...disk.stores.rows.values()].filter(([k]) => k[0] === key).sort((a, b) => cmp(a[0], b[0])).map((x) => x[1]).sort((a, b) => a.pos - b.pos)
    out[key] = `[${rows.map((r) => r.json).join(',')}]`
  }
  return out
}
const KEYS = ['ebox.mock.products', 'ebox.mock.shiftsHistory', 'ebox.mock.customers', 'ebox.sync.outbox', 'ebox.sync.cursor.u1', 'ebox.mock.networks']
const same = (tab, disk, title) => {
  const want = truth(disk)
  for (const key of KEYS) assert.equal(tab.get(key), want[key] ?? null, `${title}: ${key}`)
}
/** Скільки в копії пачок і окремих змін ключа. */
const partsOf = (disk, key = KEY) => [...disk.stores.kv.keys()].filter((k) => k.startsWith(`"~part|${key}|`)).length
const deltasOf = (disk, key = KEY) => [...disk.stores.kv.keys()].filter((k) => k.startsWith(`"~delta|${key}|`)).length
const packsOf = (disk) => disk.stores.kv.get('"~packs"')?.[1]
async function open(disk, tabs) { const tab = new Tab(disk, tabs); await tab.ready(); return tab }

let seed = 11
// mulberry32: у простого генератора молодші біти ходять по колу, і «випадкові» дії завжди ті самі
const random = (n) => {
  seed = (seed + 0x6d2b79f5) | 0
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) % n
}
const products = (n, from = 0) => Array.from({ length: n }, (_, i) => ({ id: `p${from + i}`, name: `Товар ${from + i}`, price: i }))
let passed = 0
const ok = (title) => { passed++; console.log(`✓ ${title}`) }
const KEY = 'ebox.mock.products'
const list = (tab, key = KEY) => JSON.parse(tab.get(key) ?? '[]')

/* ---------- перевірки ---------- */

async function seeded(n = 1300) {
  const disk = new Disk()
  const tabs = new Set()
  const tab = await open(disk, tabs)
  tab.set(KEY, JSON.stringify(products(n)))
  tab.set('ebox.mock.customers', JSON.stringify(products(20)))
  tab.set('ebox.sync.outbox', '[]')
  tab.set('ebox.sync.cursor.u1', '5')
  await settle(disk)
  return { disk, tabs, tab }
}

{
  const { disk, tabs, tab } = await seeded()
  assert.equal(partsOf(disk), 0)
  await tab.pack()
  assert.deepEqual(Object.keys(packsOf(disk).keys), [KEY, 'ebox.mock.customers'], 'пачками — колекції, що ростуть; черга — ні')
  assert.equal(packsOf(disk).keys[KEY].parts, 3)
  tab.close()
  disk.rowsRead = 0
  const next = await open(disk, tabs)
  same(next, disk, 'запуск з пачок')
  assert.ok(disk.rowsRead <= 20, `з rows прочитано ${disk.rowsRead}`)
  ok('запуск читає пачки, а не тисячі записів')

  const edited = list(next)
  edited[7].price = 999
  edited.push({ id: 'new', name: 'Новий' })
  next.set(KEY, JSON.stringify(edited))
  await settle(disk)
  assert.equal(deltasOf(disk), 2)
  next.close()
  disk.rowsRead = 0
  const third = await open(disk, tabs)
  same(third, disk, 'зміни після пачок')
  assert.equal(list(third)[7].price, 999)
  assert.ok(disk.rowsRead <= 20)
  ok('змінене й нове — поверх пачок')

  third.set(KEY, JSON.stringify([...list(third)].reverse()))
  await settle(disk)
  assert.equal(partsOf(disk), 0, 'порядок змінили всім — копію викинуто')
  third.close()
  const fourth = await open(disk, tabs)
  same(fourth, disk, 'інший порядок')
  await fourth.pack()
  assert.ok(partsOf(disk) === 3 && deltasOf(disk) === 0)
  fourth.close()
  same(await open(disk, tabs), disk, 'складено заново')
  ok('багато змін одразу — копію викидаємо й складаємо заново')
}

for (const [title, write] of [
  ['стара вкладка змінила товар, дія чекає в черзі', (disk) => { disk.stores.rows.set(JSON.stringify(['ebox.sync.outbox', 'op1']), [['ebox.sync.outbox', 'op1'], { pos: 0, json: '{"opId":"op1"}' }]) }],
  ['стара вкладка отримала зміни із сервера', (disk) => { disk.stores.kv.set('"ebox.sync.cursor.u1"', ['ebox.sync.cursor.u1', '9']) }],
]) {
  const { disk, tabs, tab } = await seeded()
  await tab.pack()
  tab.close()
  disk.stores.rows.set(JSON.stringify([KEY, 'p3']), [[KEY, 'p3'], { pos: 3, json: '{"id":"p3","name":"Стара вкладка"}' }])
  disk.stores.rows.delete(JSON.stringify([KEY, 'p4']))
  write(disk)
  const next = await open(disk, tabs)
  same(next, disk, title)
  assert.equal(list(next)[3].name, 'Стара вкладка')
  await settle(disk)
  assert.equal(disk.size(), 0, 'копію викинуто')
  await next.pack()
  assert.ok(packsOf(disk).keys[KEY])
  next.close()
  same(await open(disk, tabs), disk, `${title} — далі`)
  ok(title)
}

{
  const { disk, tabs, tab } = await seeded()
  await tab.pack()
  disk.stores.rows.set(JSON.stringify([KEY, 'p3']), [[KEY, 'p3'], { pos: 3, json: '{"id":"p3","name":"Стара поруч"}' }])
  tab.channel.onmessage({ data: { keys: [KEY] } }) // без позначки packs — стара версія
  await settle(disk)
  assert.equal(list(tab)[3].name, 'Стара поруч')
  assert.equal(disk.size(), 0)
  await tab.pack()
  assert.equal(disk.size(), 0, 'поруч стара вкладка — не складаємо')
  ok('стара вкладка відкрита поруч — копію викинуто одразу')
}

{
  const { disk, tabs, tab } = await seeded()
  const other = await open(disk, tabs)
  await other.pack()
  const items = list(tab) // ця вкладка не знає, що інша щойно склала пачки
  items[2].price = 22
  tab.set(KEY, JSON.stringify(items))
  await settle(disk)
  tab.close()
  other.close()
  disk.rowsRead = 0
  const next = await open(disk, tabs)
  same(next, disk, 'пачки склала інша вкладка')
  assert.ok(disk.rowsRead <= 20 && list(next)[2].price === 22)
  ok('пачки склала інша вкладка — зміни цієї в них теж є')

  const many = list(next)
  for (let i = 0; i < 300; i++) many[i].price = -1
  next.set(KEY, JSON.stringify(many))
  await settle(disk)
  assert.equal(deltasOf(disk), 300)
  next.fire(15_000)
  await settle(disk)
  assert.ok(partsOf(disk) === 3 && deltasOf(disk) === 0, 'змін багато — складено заново')
  next.close()
  same(await open(disk, tabs), disk, 'складено заново')
  ok('окремих змін накопичилось багато — складаємо заново')
}

{
  const { disk, tabs, tab } = await seeded()
  await tab.pack()
  const other = await open(disk, tabs)
  const a = list(tab)
  a[0].price = 1
  tab.set(KEY, JSON.stringify(a))
  await settle(disk)
  const b = list(other)
  assert.equal(b[0].price, 1)
  b[1].price = 2
  other.set(KEY, JSON.stringify(b))
  await settle(disk)
  assert.equal(deltasOf(disk), 2)
  same(tab, disk, 'перша вкладка')
  same(await open(disk, tabs), disk, 'третя вкладка')
  ok('дві вкладки нової версії пишуть одну копію')
}

for (const [title, spoil] of [
  ['немає однієї пачки', (disk) => disk.stores.kv.delete(JSON.stringify(`~part|${KEY}|000001`))],
  ['пачка коротша', (disk) => { disk.stores.kv.get(JSON.stringify(`~part|${KEY}|000001`))[1].ids.pop() }],
  ['зміна без даних', (disk) => disk.stores.kv.set(JSON.stringify(`~delta|${KEY}|p1`), [`~delta|${KEY}|p1`, { gone: true }])],
  ['опис від іншої версії', (disk) => { packsOf(disk).v = 99 }],
]) {
  const { disk, tabs, tab } = await seeded()
  await tab.pack()
  tab.close()
  spoil(disk)
  const next = await open(disk, tabs)
  same(next, disk, title)
  const edited = list(next)
  edited[0].price = 77
  next.set(KEY, JSON.stringify(edited))
  await settle(disk)
  next.close()
  same(await open(disk, tabs), disk, `${title} — далі`)
  ok(`зіпсована копія: ${title} — читаємо головне`)
}

{
  const { disk, tabs, tab } = await seeded()
  await tab.pack()
  tab.close()
  disk.badPart = true
  const next = new Tab(disk, tabs)
  await settle(disk)
  next.fire(300)
  await next.ready()
  same(next, disk, 'пачки не читаються')
  assert.equal(next.win.DS.storageMode(), 'indexeddb')
  ok('зіпсована копія: браузер не може її прочитати — запуск усе одно з даними')
}

{
  const { disk, tabs, tab } = await seeded()
  disk.limit = 100
  await tab.pack()
  assert.equal(partsOf(disk), 0)
  assert.equal(tab.win.__notices.length, 0, 'людину не турбуємо')
  disk.limit = Infinity
  tab.close()
  const next = await open(disk, tabs)
  await next.pack()
  assert.ok(disk.size() > 0)
  disk.failNext = 1
  const edited = list(next)
  edited[5].price = 55
  next.set(KEY, JSON.stringify(edited))
  await settle(disk)
  next.fire(5000)
  await settle(disk)
  assert.equal(list({ get: () => truth(disk)[KEY] })[5].price, 55, 'з другої спроби записано')
  assert.equal(disk.size(), 0, 'копія звільнила місце')
  next.close()
  same(await open(disk, tabs), disk, 'після браку місця')
  ok('немає місця: копія не заважає даним і поступається місцем')
}

{
  const { disk, tabs, tab } = await seeded()
  tab.fire(15_000)
  while (!disk.rowsRead) await nap() // складає пачки — і саме тоді продаж
  const items = list(tab)
  items[9].price = 999
  tab.set(KEY, JSON.stringify(items))
  await settle(disk)
  assert.equal(disk.aborted, 1)
  assert.equal(partsOf(disk), 0)
  tab.fire(30_000)
  await settle(disk)
  assert.equal(partsOf(disk), 3, 'повтор склав')
  tab.close()
  const next = await open(disk, tabs)
  same(next, disk, 'запис під час складання')
  assert.equal(list(next)[9].price, 999)
  ok('запис даних не чекає, поки складаються пачки')
}

{
  const { disk, tabs, tab } = await seeded()
  await tab.pack()
  tab.remove(KEY)
  await settle(disk)
  assert.equal(partsOf(disk) + deltasOf(disk), 0, 'вийшли з акаунта — і в пачках даних немає')
  tab.close()
  assert.equal((await open(disk, tabs)).get(KEY), null)
  ok('дані видалили — зникли й з пачок')
}

{
  const disk = new Disk()
  const tabs = new Set()
  const tab = await open(disk, tabs)
  tab.set(KEY, '[]') // новий магазин: товарів ще немає
  tab.set('ebox.sync.cursor.u1', '1')
  await settle(disk)
  await tab.pack()
  tab.set(KEY, JSON.stringify(products(600))) // Excel або перша синхронізація — одразу багато
  await settle(disk)
  tab.close()
  const next = await open(disk, tabs)
  same(next, disk, 'порожня колекція, потім 600 товарів')
  assert.equal(list(next).length, 600)
  await next.pack()
  assert.equal(partsOf(disk), 2)
  next.set(KEY, '[]')
  await settle(disk)
  next.close()
  const empty = await open(disk, tabs)
  same(empty, disk, 'усе видалили')
  await empty.pack()
  empty.set(KEY, JSON.stringify(products(501)))
  await settle(disk)
  empty.close()
  assert.equal(list(await open(disk, tabs)).length, 501)
  ok('порожня колекція, а потім одразу сотні записів')
}

{
  const { disk, tabs, tab } = await seeded()
  await tab.pack()
  tab.set(KEY, JSON.stringify(list(tab).filter((p) => p.id !== 'p7')))
  await settle(disk)
  assert.equal([...disk.stores.kv.values()].filter((x) => JSON.stringify(x).includes('Товар 7"') && String(x[0]).includes(KEY)).length, 0, 'видаленого на диску немає')
  tab.fire(30_000)
  await settle(disk)
  assert.equal(partsOf(disk), 3, 'невдовзі складено знову')
  tab.close()
  same(await open(disk, tabs), disk, 'після видалення')
  ok('видалений запис зникає з диска одразу, а не лише з екрана')
}

// випадкові дії, вкладки й обриви живлення посеред запису
let crashes = 0
let fromPacks = 0
for (let round = 0; round < 60; round++) {
  const { disk, tabs, tab } = await seeded(400 + random(900))
  let open1 = [tab]
  for (let step = 0; step < 14; step++) {
    const me = open1[random(open1.length)]
    const what = random(10)
    if (what < 5) {
      const items = list(me)
      for (let i = 0; i <= random(6); i++) if (items.length) items[random(items.length)].price = random(1000)
      if (random(8) === 0 && items.length) items.splice(random(items.length), 1 + random(3))
      if (random(3) === 0) items.push(...products(1 + random(5), 10000 + round * 1000 + step * 10))
      if (random(12) === 0) items.reverse()
      if (random(15) === 0) items.length = 0
      if (random(15) === 0) items.push(...products(501 + random(300), 50000 + round * 10000 + step * 1000))
      me.set(KEY, JSON.stringify(items))
      me.set('ebox.sync.outbox', JSON.stringify(random(2) ? [] : [{ opId: `o${step}`, n: random(100) }]))
    } else if (what === 5) me.set('ebox.mock.shiftsHistory', JSON.stringify(products(random(700))))
    else if (what === 6) me.set('ebox.sync.cursor.u1', String(10 + step))
    else if (what === 7) { me.fire(15_000); me.fire(1000); if (random(2)) await settle(disk) }
    else if (what === 8 && open1.length < 3) { const t = await open(disk, tabs); open1.push(t) }
    if (random(4) === 0) {
      // обрив посеред запису
      for (let i = random(12); i > 0; i--) await nap()
      disk.crash()
      crashes++
      open1.forEach((t) => t.close())
      const before = disk.rowsRead
      const next = await open(disk, tabs)
      same(next, disk, `раунд ${round}, крок ${step}`)
      if (packsOf(disk)?.keys[KEY] && partsOf(disk) && disk.rowsRead - before < 50) fromPacks++
      open1 = [next]
    } else if (random(2)) await settle(disk)
  }
  await settle(disk)
  open1.forEach((t) => t.close())
  same(await open(disk, tabs), disk, `раунд ${round}, кінець`)
}
assert.ok(crashes > 100 && fromPacks > 20, `обривів ${crashes}, запусків з пачок ${fromPacks}`)
ok(`випадкові дії: 60 раундів, обривів посеред запису ${crashes}, з них запусків з пачок ${fromPacks}`)

console.log(`\n✓ Усі ${passed} перевірок пройшли`)
process.exit(0)
