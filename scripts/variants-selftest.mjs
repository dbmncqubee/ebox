// Товар з варіантами (src/lib/variants.js, products.js saveVariants, products-excel.js) — без браузера й сервера:
// зберегти, змінити, прибрати варіант, вимкнути варіанти; Excel туди й назад без дублів; помилки рядків; старі таблиці.
//   node scripts/variants-selftest.mjs
// Власник 2026-12-16, варіант Б: «чтобы вариантный товар сперва нужно было включить … каждая вкладка отвечает за каждый свой
// вариант … нужно также таблицы когда загружаем или выгружаем там тоже варианты должны быть».
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { pathToFileURL } from 'node:url'
import path from 'node:path'
import * as XLSX from 'xlsx'

const SRC = path.resolve(import.meta.dirname, '../src')
const stub = (code) => ({ url: `data:text/javascript,${encodeURIComponent(code)}`, shortCircuit: true })
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === '@/lib/networks')
      return stub(`export const canNetwork = () => true; export const ownStockSight = () => 'qty'; export const hasRule = (n, s, rule) => !(globalThis.__deny ?? []).includes(rule); export const getNetworkCurrencies = () => []; export const subscribe = () => () => {}`)
    if (specifier === '@/lib/photos')
      return stub(
        `const ref = (p) => String(p).startsWith('ph:'); export const photoBlobs = async (refs) => new Map(refs.map((r) => [r, new Blob([r], { type: 'image/webp' })])); export const storePhoto = async (p) => p; export const storePhotos = async (l) => [...(l ?? [])]; export const isPhoto = ref; export const isPhotoRef = ref; export const isLegacyPhoto = () => false`
      )
    if (specifier === '@/lib/xlsx-file') return { url: pathToFileURL(path.join(import.meta.dirname, 'products-import-xlsx-stub.mjs')).href, shortCircuit: true }
    if (specifier.startsWith('@/')) {
      const file = path.join(SRC, specifier.slice(2))
      return next(pathToFileURL(/\.[cm]?jsx?$/.test(file) ? file : `${file}.js`).href, context)
    }
    return next(specifier, context)
  },
})
const memory = new Map()
globalThis.localStorage ??= { getItem: (k) => memory.get(k) ?? null, setItem: (k, v) => memory.set(k, String(v)), removeItem: (k) => memory.delete(k) }
globalThis.window ??= { addEventListener() {}, removeEventListener() {} }

const P = await import('@/lib/products')
const V = await import('@/lib/variants')
const E = await import('@/lib/products-excel')
const files = await import('@/lib/xlsx-file')
const { readZip } = await import('@/lib/zip')

const network = { id: 'n1', currencies: [], groups: [], productGroups: [] }
const store = { id: 's1', name: 'Тест' }
const all = () => P.getProductsSnapshot()
const byName = (name) => all().find((p) => p.name === name)
let passed = 0
const ok = async (name, fn) => {
  await fn()
  passed++
  console.log(`✓ ${name}`)
}
const opt = (color, size) => [{ name: 'Колір', value: color }, { name: 'Розмір', value: size }]
const card = (over = {}) => ({ codes: [], sku: 'TS-1', salePrice: '450', purchasePrice: '210', vat: '20', uktzed: '', specs: [], photos: [], mainPhoto: 0, ...over })
const common = (over = {}) => ({ name: 'Футболка базова', unit: 'pcs', groupId: 'g1', discount: { mode: 'inherit' }, photos: ['ph:all'], mainPhoto: 0, ...over })
const xlsx = (rows) => {
  const book = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(rows), 'Аркуш1')
  return new File([XLSX.write(book, { type: 'array', bookType: 'xlsx' })], 'т.xlsx')
}
const ctx = () => ({ network, products: all(), showPurchase: true, storeId: store.id })
const load = async (rows) => {
  const parsed = await E.parseProductsFiles([xlsx(rows)], ctx())
  const items = parsed.items.map(({ photoSources: _p, commonSources: _c, existing: _e, ...i }) => ({ ...i, card: (({ groupPath, ...c }) => ({ ...c, ...(groupPath !== undefined ? { groupId: groupPath } : {}) }))(i.card) }))
  return { parsed, result: await P.importProducts(network.id, store.id, items) }
}

let plain
await ok('звичайний товар — як був, без варіанта', async () => {
  plain = await P.addProduct('n1', 's1', { name: 'Футболка базова', codes: ['4820000000017'], sku: 'OLD', salePrice: '450', purchasePrice: '200', quantity: '7', photos: ['ph:own'], groupId: 'g1', unit: 'pcs' })
  assert.equal(V.isVariant(plain), false)
  assert.equal(V.collapseVariants(all(), V.variantGroups(all())), all())
})

await ok('увімкнули варіанти: той самий запис стає першим варіантом, залишок і штрихкод — його', async () => {
  const saved = await P.saveVariants('n1', 's1', {
    common: common(),
    items: [
      { id: plain.id, options: opt('Чорний', 'M'), card: card({ codes: ['4820000000017'], sku: 'OLD', photos: ['ph:own'] }) },
      { options: opt('Чорний', 'L'), card: card({ codes: ['4820000000024'], quantity: '3', minStock: '2' }) },
      { options: opt('Білий', 'M'), card: card({ salePrice: '490,50', quantity: '0' }) },
    ],
  })
  assert.equal(saved.length, 3)
  assert.equal(all().length, 3)
  const first = P.getProductById(plain.id)
  assert.equal(first.name, 'Футболка базова, чорний, M')
  assert.equal(first.stock.s1, 7)
  assert.equal(first.code, '4820000000017')
  assert.deepEqual(first.photos, ['ph:own', 'ph:all'])
  assert.deepEqual(V.ownPhotosOf(first), ['ph:own'])
  const white = byName('Футболка базова, білий, M')
  assert.equal(white.salePrice, 490.5)
  assert.deepEqual(white.photos, ['ph:all'])
  assert.equal(byName('Футболка базова, чорний, L').stock.s1, 3)
  assert.equal(byName('Футболка базова, чорний, L').minStock.s1, 2)
  const g = [...V.variantGroups(all()).values()][0]
  assert.equal(g.base, 'Футболка базова')
  assert.deepEqual(g.names, ['Колір', 'Розмір'])
  assert.deepEqual(g.variants.map(V.optionLabel), ['Чорний, M', 'Чорний, L', 'Білий, M'])
  assert.deepEqual(g.face.photos, ['ph:all'])
})

const groupId = () => [...V.variantGroups(all()).keys()][0]
const itemsNow = () => V.siblingsOf(all(), all().find(V.isVariant)).map((p) => ({ id: p.id, options: V.optionsOf(p), card: card({ codes: [p.code, ...(p.altCodes ?? [])].filter(Boolean), sku: p.sku, salePrice: String(p.salePrice), photos: V.ownPhotosOf(p) }) }))

await ok('однаковий варіант двічі, чужий штрихкод, забагато фото, порожнє значення — помилка з номером, нічого не збережено', async () => {
  const before = all()
  const bad = async (change, item, text) => {
    const items = itemsNow()
    change(items)
    await assert.rejects(P.saveVariants('n1', 's1', { variantGroupId: groupId(), common: common(), items }), (e) => e.item === item && text.test(e.message))
    assert.equal(all(), before)
  }
  await bad((i) => (i[2].options = opt('чорний', 'm')), 2, /уже є/)
  await bad((i) => i[2].card.codes.push('4820000000024'), 2, /4820000000024|уже є/)
  await bad((i) => (i[1].card.photos = Array.from({ length: 8 }, (_, n) => `ph:${n}`)), 1, /Не більше 8 фото/)
  await bad((i) => (i[0].options = [{ name: 'Колір', value: ' ' }]), 0, /Впишіть/)
})

await ok('штрихкоди двох варіантів можна поміняти місцями одним збереженням', async () => {
  const items = itemsNow()
  ;[items[0].card.codes, items[1].card.codes] = [items[1].card.codes, items[0].card.codes]
  await P.saveVariants('n1', 's1', { variantGroupId: groupId(), common: common(), items })
  assert.equal(P.getProductById(plain.id).code, '4820000000024')
  await P.saveVariants('n1', 's1', { variantGroupId: groupId(), common: common(), items: itemsNow().map((x, i, l) => ({ ...x, card: { ...x.card, codes: i < 2 ? l[1 - i].card.codes : x.card.codes } })) })
  assert.equal(P.getProductById(plain.id).code, '4820000000017')
})

await ok('назва, група, фото товару — для всіх варіантів, і для доданого деінде, якого у вікні не було', async () => {
  const items = itemsNow()
  await P.saveVariants('n1', 's1', { variantGroupId: groupId(), common: common({ name: 'Футболка Класик', groupId: 'g2', photos: ['ph:new'] }), items: items.slice(0, 2) })
  const white = byName('Футболка Класик, білий, M')
  assert.ok(white)
  assert.equal(white.groupId, 'g2')
  assert.deepEqual(white.photos, ['ph:new'])
  await P.saveVariants('n1', 's1', { variantGroupId: groupId(), common: common(), items: itemsNow() })
})

await ok('група з панелі вибраних — переносяться всі варіанти товару', async () => {
  await P.setProductsGroup('n1', 's1', [plain.id], 'g9')
  assert.ok(all().every((p) => p.groupId === 'g9'))
  await P.setProductsGroup('n1', 's1', [plain.id], 'g1')
})

await ok('без правила «Бачити ціну закупівлі» вона лишається; без «Видаляти товари» варіант не прибрати', async () => {
  await P.saveVariants('n1', 's1', { variantGroupId: groupId(), common: common(), items: itemsNow().map((x) => ({ ...x, card: { ...x.card, purchasePrice: undefined } })) })
  assert.equal(P.getProductById(plain.id).purchasePrice, 210)
  globalThis.__deny = ['productsDelete']
  await assert.rejects(P.saveVariants('n1', 's1', { variantGroupId: groupId(), common: common(), items: itemsNow().slice(0, 2), removeIds: [itemsNow()[2].id] }), /прав/)
  globalThis.__deny = []
})

await ok('старий вигляд варіанта (до 2026-12-06) — звичайний товар', async () => {
  const raw = JSON.parse(localStorage.getItem([...memory.keys()].find((k) => /products/i.test(k))))
  const key = [...memory.keys()].find((k) => /products/i.test(k))
  memory.set(key, JSON.stringify([...raw, { id: 'old', networkId: 'n2', name: 'Стара S', stock: {}, variant: { groupId: 'x', base: 'Стара', options: [] } }]))
  assert.equal(P.getProductById('old').variant, undefined)
  memory.set(key, JSON.stringify(raw))
  assert.equal(all().filter(V.isVariant).length, 3)
})

let table
await ok('Excel: вивантажили — кожен варіант своїм рядком, «Варіант: …» і «Загальне фото»', async () => {
  await P.addProduct('n1', 's1', { name: 'Кава', codes: [], sku: 'C-1', salePrice: '60', quantity: '5', photos: [], unit: 'pcs' })
  const done = await E.exportProductsXlsx({ network, store, products: all(), showPurchase: true, vatPayer: true })
  assert.equal(done.count, 4)
  const zip = [...readZip(await files.saved.file.arrayBuffer())]
  table = files.saved.table.rows
  const at = (h) => table[0].indexOf(h)
  assert.equal(at('Варіант: Колір'), at('Назва') + 1)
  assert.equal(at('Варіант: Розмір'), at('Назва') + 2)
  assert.deepEqual(table.slice(1, 4).map((r) => [r[at('Назва')], r[at('Варіант: Колір')], r[at('Варіант: Розмір')]]), [['Футболка базова', 'Чорний', 'M'], ['Футболка базова', 'Чорний', 'L'], ['Футболка базова', 'Білий', 'M']])
  assert.deepEqual(table.slice(1, 5).map((r) => r[at('Загальне фото')]), ['Футболка базова.webp', 'Футболка базова.webp', 'Футболка базова.webp', ''])
  assert.deepEqual(table.slice(1, 4).map((r) => r[at('Фото')]), ['OLD.webp', '', ''])
  assert.equal(zip.filter((f) => f.name.startsWith('Фото/')).length, 2)
})

await ok('Excel: той самий файл назад — нічого не додалось і не змінилось (з ID і без ID)', async () => {
  const before = structuredClone(all())
  for (const rows of [table, table.map((r) => r.slice(1))]) {
    const { parsed, result } = await load(rows)
    assert.deepEqual(parsed.errors, [])
    assert.equal(result.added.length, 0)
    assert.equal(result.updated.length, 4)
    assert.deepEqual(all().map(({ groupId: _g, ...p }) => p), before.map(({ groupId: _g, ...p }) => p))
  }
})

await ok('Excel: нові варіанти й новий товар — за назвою й значеннями; ціна — своя в кожного', async () => {
  const { parsed, result } = await load([
    ['Назва', 'Варіант: Колір', 'Варіант: Розмір', 'Артикул', 'Ціна продажу', 'Одиниця'],
    ['Футболка базова', 'Білий', 'XL', 'TS-1', 510, 'шт'],
    ['Футболка базова', 'білий', 'm', 'TS-1', 495, 'шт'],
    ['Кеди', 'Чорний', '40', 'K', 900, 'шт'],
    ['Кеди', 'Чорний', '41', 'K', 950, 'шт'],
    ['Шкарпетки', '', '', 'K', 50, 'пара'],
  ])
  assert.deepEqual(parsed.errors, [])
  assert.equal(result.added.length, 4)
  assert.equal(result.updated.length, 1)
  const groups = [...V.variantGroups(all()).values()]
  assert.deepEqual(groups.map((g) => [g.base, g.variants.length]), [['Футболка базова', 4], ['Кеди', 2]])
  const xl = byName('Футболка базова, білий, XL')
  assert.deepEqual(xl.photos, ['ph:all'])
  assert.equal(xl.variant.pos, 3)
  assert.equal(byName('Футболка базова, білий, m')?.salePrice ?? byName('Футболка базова, білий, M')?.salePrice, 495)
  assert.equal(V.isVariant(byName('Шкарпетки')), false)
})

await ok('Excel: повтор варіанта, інша назва чи група в одному товарі — помилка рядка', async () => {
  const id = plain.id
  const { parsed } = await load([
    ['ID', 'Назва', 'Варіант: Колір', 'Група', 'Одиниця'],
    ['', 'Шапка', 'Синя', 'А', 'шт'],
    ['', 'Шапка', 'синя', 'А', 'шт'],
    ['', 'Шапка', 'Біла', 'Б', 'шт'],
    ['', 'Шапка', 'Руда', '', 'кг'],
    ['', '', 'Руда', '', 'шт'],
  ])
  assert.deepEqual(parsed.errors.map((e) => e.row), [3, 4, 5, 6])
  assert.match(parsed.errors[0].message, /такий самий варіант «синя», як у рядку 2/)
  assert.match(parsed.errors[1].message, /група — не як у рядку 2/)
  assert.match(parsed.errors[2].message, /одиниця — не як у рядку 2/)
  assert.equal(P.getProductById(id).variant.options.length, 2)
})

await ok('Excel: перейменували товар за ID — нова назва в усіх варіантах, і в тих, яких у файлі немає', async () => {
  const { parsed } = await load([
    ['ID', 'Назва', 'Варіант: Колір', 'Варіант: Розмір'],
    [plain.id, 'Футболка Про', 'Чорний', 'M'],
  ])
  assert.deepEqual(parsed.errors, [])
  const g = V.variantGroups(all()).get(P.getProductById(plain.id).variant.groupId)
  assert.ok(g.variants.length === 4 && g.variants.every((p) => p.name.startsWith('Футболка Про, ') && p.variant.base === 'Футболка Про'))
})

await ok('Excel: стара таблиця без стовпців варіантів — назва й характеристики варіанта лишаються', async () => {
  const { result } = await load([
    ['ID', 'Назва', 'Ціна продажу'],
    [plain.id, 'Щось своє', 777],
  ])
  assert.equal(result.updated.length, 1)
  const p = P.getProductById(plain.id)
  assert.equal(p.name, 'Футболка Про, чорний, M')
  assert.equal(p.salePrice, 777)
})

await ok('фото варіанта без артикула й штрихкоду: у назві файлу немає коми, тож файл знаходиться при завантаженні', async () => {
  const list = all().filter((p) => p.variant).map((p) => ({ ...p, sku: '', code: '', altCodes: [], photos: ['ph:own', ...p.variant.common] }))
  await E.exportProductsXlsx({ network, store, products: list, showPurchase: true })
  const names = [...readZip(await files.saved.file.arrayBuffer())].map((f) => f.name).filter((n) => n.startsWith('Фото/'))
  assert.ok(names.length >= list.length)
  assert.ok(names.every((n) => !/[,;]/.test(n)), names.join(' | '))
  assert.equal(new Set(names).size, names.length)
})

await ok('фото з Excel: свої — варіанту, загальні — всім', async () => {
  const gid = P.getProductById(plain.id).variant.groupId
  P.setImportedPhotos('n1', 's1', new Map([[plain.id, ['ph:a', 'ph:b']], [`variants:${gid}`, ['ph:c']]]))
  assert.deepEqual(P.getProductById(plain.id).photos, ['ph:a', 'ph:b', 'ph:c'])
  assert.deepEqual(byName('Футболка Про, чорний, L').photos, ['ph:c'])
})

await ok('варіант у вікні не чіпали — чужі зміни в ньому лишаються, загальне — нове', async () => {
  const list = V.siblingsOf(all(), P.getProductById(plain.id))
  const other = list[1]
  const items = (price) => list.map((p) => (p.id === other.id ? { id: p.id, options: p.variant.options, card: card({ codes: [], salePrice: price }) } : { id: p.id, options: p.variant.options, keep: true }))
  const base = { variantGroupId: list[0].variant.groupId, common: common({ name: 'Футболка Про', photos: ['ph:c'] }) }
  await P.saveVariants('n1', 's1', { ...base, items: items('777') })
  const stale = list.map((p) => ({ id: p.id, options: p.variant.options, keep: true }))
  await P.saveVariants('n1', 's1', { ...base, common: { ...base.common, name: 'Футболка Макс' }, items: stale })
  const after = P.getProductById(other.id)
  assert.equal(Number(after.salePrice), 777)
  assert.ok(after.name.startsWith('Футболка Макс, '))
  assert.equal(V.siblingsOf(all(), after).length, list.length)
  assert.deepEqual(P.getProductById(plain.id).photos, ['ph:a', 'ph:b', 'ph:c'])
})

await ok('вимкнули варіанти: лишився один — знову звичайний товар, решту видалено', async () => {
  const list = V.siblingsOf(all(), P.getProductById(plain.id))
  const [saved] = await P.saveVariants('n1', 's1', { variantGroupId: list[0].variant.groupId, common: common({ name: 'Футболка', photos: ['ph:c'] }), items: [{ id: plain.id, options: [], card: card({ codes: ['4820000000017'], photos: ['ph:a'] }) }], removeIds: list.slice(1).map((p) => p.id), plain: true })
  assert.equal(saved.variant, undefined)
  assert.equal(saved.name, 'Футболка')
  assert.deepEqual(saved.photos, ['ph:a', 'ph:c'])
  assert.equal(saved.stock.s1, 7)
  assert.equal(all().filter((p) => p.name.startsWith('Футболка')).length, 1)
})

await ok('шаблон: «Варіант: Колір» і «Варіант: Розмір» — після «Назви»', async () => {
  const columns = E.productsTemplate({ network, showPurchase: true }).columns
  const i = columns.findIndex((c) => c.key === 'name')
  assert.deepEqual(columns.slice(i + 1, i + 3).map((c) => c.header), ['Варіант: Колір', 'Варіант: Розмір'])
  assert.ok(columns[i + 1].hint)
})

await ok('рядки списку: згорнуто — один рядок, розгорнуто чи пошук — з варіантами', async () => {
  const list = all()
  const groups = V.variantGroups(list)
  const entries = V.collapseVariants(list, groups)
  const gid = [...groups.keys()][0]
  const closed = V.variantRows(entries, new Set())
  assert.equal(closed.length, entries.length)
  assert.equal(V.variantRows(entries, new Set([gid])).length, entries.length + groups.get(gid).variants.length)
  assert.ok(V.variantRows(entries, new Set(), true).some((x) => x.child))
  assert.deepEqual(V.combine([{ name: 'Колір', values: ['А', 'Б'] }, { name: 'Розмір', values: ['S', 'M'] }]).map(V.labelOf), ['А, S', 'А, M', 'Б, S', 'Б, M'])
})

await ok('30 × 30 × 30 × 30 значень — рахуємо, скільки, а не складаємо 810 000 рядків', () => {
  const values = Array.from({ length: 30 }, (_, i) => String(i))
  assert.equal(V.combineCount(['а', 'б', 'в', 'г'].map((name) => ({ name, values }))), 810000)
  assert.equal(V.combineCount([{ name: 'а', values: [] }]), 0)
})

await ok('«Товари» точки — лише її товари: доданий тут, розпроданий (0), з мінімумом; варіанти — разом; без точки — окремо', () => {
  const v = (id, extra) => ({ id, variant: { groupId: 'g', base: 'Футболка', common: [], options: [{ name: 'Колір', value: id }] }, ...extra })
  const list = [{ id: 'added', placedAt: { a: true } }, { id: 'sold', stock: { a: 0 } }, { id: 'min', minStock: { a: 2 } }, { id: 'other', stock: { b: 5 } }, { id: 'old' }, v('v1', { stock: { a: 1 } }), v('v2', {})]
  const ids = (x) => x.map((p) => p.id)
  assert.deepEqual(ids(P.productsAt(list, 'a')), ['added', 'sold', 'min', 'v1', 'v2'])
  assert.deepEqual(ids(P.productsAt(list, 'b')), ['other'])
  assert.deepEqual(ids(P.unplacedProducts(list, ['a', 'b'])), ['old'])
  // магазин «b» видалили — його товар без точки
  assert.deepEqual(ids(P.unplacedProducts(list, ['a'])), ['other', 'old'])
  // каса й «Товари»: магазинів кілька — товар без точки чекає власника; магазин один (і склад) — він його
  const [a, b, w] = [{ id: 'a', kind: 'stores' }, { id: 'b', kind: 'stores' }, { id: 'b', kind: 'warehouses' }]
  const two = P.pointProducts(list, 'a', [a, b])
  assert.deepEqual([ids(two.products), ids(two.unplaced)], [['added', 'sold', 'min', 'v1', 'v2'], ['old']])
  const one = P.pointProducts(list, 'a', [a, w])
  assert.deepEqual([ids(one.products), ids(one.unplaced)], [['added', 'sold', 'min', 'old', 'v1', 'v2'], []])
  assert.deepEqual(ids(P.pointProducts(list, 'b', [a, w]).products), ['other'])
  // працівник бачить лише «є / немає» складу (запису залишку в товарі немає) — товар складу не стає товаром магазину
  const have = (p, id) => P.isPlacedAt(p, id) || (p.id === 'old' && id === 'b')
  assert.deepEqual(ids(P.pointProducts(list, 'a', [a, w], have).products), ['added', 'sold', 'min', 'v1', 'v2'])
})

console.log(`\nУсе гаразд: ${passed}`)
// канал розбору файлів (lib/products-excel) тримає процес
process.exit(0)
