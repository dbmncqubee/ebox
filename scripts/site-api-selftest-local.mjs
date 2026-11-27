/**
 * Перевірка «API для сайту» на ЦЬОМУ комп’ютері (PGlite у пам’яті, Railway не зачіпається): ключі, вимкнене API, каталог
 * (звичайний товар, товар з варіантами, ціна в валюті → ₴, характеристики, фото, без закупівлі), залишки «точно» і «є / закінчується /
 * немає», вибрані точки, «лише в наявності», зміни за курсором, resync, потік наживо, видалення, видалений ключ, права.
 * Запуск: node scripts/site-api-selftest-local.mjs
 */
import http from 'node:http'
import { PGlite } from '@electric-sql/pglite'
import { PGLiteSocketServer } from '@electric-sql/pglite-socket'

const PORT = 55441
const db = await PGlite.create()
const server = new PGLiteSocketServer({ db, port: PORT, host: '127.0.0.1', maxConnections: 30 })
await server.start()
process.env.DATABASE_URL = `postgres://postgres:postgres@127.0.0.1:${PORT}/postgres`
process.env.KEP_SECRET ||= 'selftest-secret'
// Нова пошта — підставна (справжню не чіпаємо): ключ 32 hex — «правильний», інакше помилка
const npCalls = []
const npMock = http.createServer(async (req, res) => {
  let raw = ''
  for await (const c of req) raw += c
  const b = JSON.parse(raw)
  npCalls.push(b)
  const ok = (data) => res.end(JSON.stringify({ success: true, data, errors: [] }))
  if (b.calledMethod === 'getCounterparties') return b.apiKey === 'f'.repeat(32) ? ok([{ Ref: 'x' }]) : res.end(JSON.stringify({ success: false, data: [], errors: ['API key expired'] }))
  if (b.calledMethod === 'getCities') return ok([{ Ref: '8d5a980d-391c-11dd-90d9-001a92567626', Description: 'Київ', AreaDescription: 'Київська', SettlementTypeDescription: 'місто' }])
  if (b.calledMethod === 'getWarehouses')
    return ok([
      { Ref: '1ec09d88-e1c2-11e3-8c4a-0050568002cf', Number: '5', Description: 'Відділення №5', ShortAddress: 'Київ, Хрещатик, 1', CategoryOfWarehouse: 'Branch', PlaceMaxWeightAllowed: '1100' },
      { Ref: '2ec09d88-e1c2-11e3-8c4a-0050568002cf', Number: '7005', Description: 'Поштомат №7005', ShortAddress: 'Київ, Хрещатик, 2', CategoryOfWarehouse: 'Postomat', PlaceMaxWeightAllowed: '20' },
    ])
  if (b.calledMethod === 'getCounterpartyContactPersons') return ok([{ Ref: 'c0000000-0000-0000-0000-000000000001', Phones: '380501234567' }])
  if (b.modelName === 'Counterparty' && b.calledMethod === 'save') return ok([{ Ref: 'r0000000-0000-0000-0000-000000000001', ContactPerson: { data: [{ Ref: 'r0000000-0000-0000-0000-000000000002' }] } }])
  if (b.modelName === 'InternetDocument' && b.calledMethod === 'save') return ok([{ Ref: 'd0000000-0000-0000-0000-000000000001', IntDocNumber: '20450000000001', CostOnSite: 70, EstimatedDeliveryDate: '28.11.2026' }])
  if (b.modelName === 'InternetDocument' && b.calledMethod === 'delete') return ok([{ Ref: b.methodProperties.DocumentRefs }])
  ok([])
})
await new Promise((r) => npMock.listen(0, '127.0.0.1', r))
process.env.NP_URL = `http://127.0.0.1:${npMock.address().port}/`

const { migrate, pool, nextSeq } = await import('../server/db.js')
const auth = await import('../server/auth.js')
const sync = await import('../server/sync.js')
const siteApi = await import('../server/shop-api.js')
const novaposhta = await import('../server/novaposhta.js')
await migrate()

let failed = 0
const check = (name, ok, extra) => {
  if (!ok) failed++
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${!ok && extra !== undefined ? ` → ${JSON.stringify(extra).slice(0, 400)}` : ''}`)
}

// HTTP — як на сервері: /api/v1/* без входу
const web = http.createServer((req, res) => siteApi.handleSiteApi(req, res, new URL(req.url, 'http://127.0.0.1')))
await new Promise((r) => web.listen(0, '127.0.0.1', r))
const BASE = `http://127.0.0.1:${web.address().port}/api/v1`
let KEY = ''
const get = async (path, key = KEY, init = {}) => {
  const res = await fetch(BASE + path, { ...init, headers: { Authorization: `Bearer ${key}`, ...(init.headers ?? {}) } })
  return { status: res.status, body: await res.json().catch(() => null) }
}

const t = Date.now()
const owner = (await auth.register({ lastName: 'Власник', firstName: 'Олег', email: `api${t}@t.test`, password: 'Test12345!' })).user
const member = (await auth.register({ lastName: 'Продавець', firstName: 'Іван', email: `apim${t}@t.test`, password: 'Test12345!' })).user
const who = { user: owner }
const nid = 'n' + t
let op = 0
const put = (collection, data) => sync.push(who, { ops: [{ opId: `o${op++}`, type: 'put', collection, id: data.id, data }] })
const del = (collection, id) => sync.push(who, { ops: [{ opId: `o${op++}`, type: 'delete', collection, id }] })

let net = {
  id: nid,
  ownerId: owner.id,
  memberIds: [member.id],
  memberPermissions: { [member.id]: { v: 2, network: {}, locations: { s1: { productsView: true } } } },
  name: 'Форсаж',
  stores: [
    { id: 's1', name: 'Центр', address: 'вул. Соборна, 12' },
    { id: 's2', name: 'Захід', address: '' },
  ],
  warehouses: [{ id: 'w1', name: 'Склад', address: '' }],
  currencies: [{ code: 'USD', kind: 'fiat', rateMode: 'manual', manualRate: 40 }],
  productGroups: [
    { id: 'g1', name: 'Мопеди' },
    { id: 'g2', name: 'Двигун', parentId: 'g1' },
  ],
}
await put('networks', net)
const ph = (c) => 'ph:' + c.repeat(64)
const simple = { id: 'p1', networkId: nid, name: 'Головка циліндра 110cc', sku: 'TT-1', code: '4820000000011', unit: 'pcs', salePrice: 30, saleCurrency: 'USD', purchasePrice: 20, purchaseCurrency: 'USD', groupId: 'g2', photos: [ph('a'), ph('b')], mainPhoto: 1, minStock: { w1: 2 }, specs: [{ name: 'Об’єм', value: '110 см³' }] }
const variant = (id, options, extra = {}) => ({
  id,
  networkId: nid,
  name: `Шолом (${options.map((o) => o.value).join(' ')})`,
  sku: id.toUpperCase(),
  code: '',
  unit: 'pcs',
  salePrice: 1800,
  saleCurrency: 'UAH',
  purchasePrice: 900,
  groupId: 'g1',
  photos: [ph('c')],
  mainPhoto: 0,
  specs: [{ name: 'Бренд', value: 'Virtue' }],
  variant: { groupId: 'vg1', base: 'Шолом', options, attributes: [{ name: 'Розмір', values: ['S', 'M', 'L'] }], own: { sale: false, purchase: false, photos: false } },
  ...extra,
})
await put('products', simple)
await put('products', variant('v-m', [{ name: 'Розмір', value: 'M' }], { salePrice: 2100, variant: { groupId: 'vg1', base: 'Шолом', options: [{ name: 'Розмір', value: 'M' }], attributes: [{ name: 'Розмір', values: ['S', 'M', 'L'] }], own: { sale: true, purchase: false, photos: false } } }))
await put('products', variant('v-s', [{ name: 'Розмір', value: 'S' }], { minStock: { s1: 2 } }))
await put('products', { id: 'p3', networkId: nid, name: 'Свічка запалювання', sku: 'SP-1', unit: 'pcs', salePrice: 120, saleCurrency: 'UAH', photos: [], specs: [] })

// ключі: власник створює; учасник без правила «Сайт і API» — ні
const created = await siteApi.createKey(who, { networkId: nid, name: 'Сайт' })
KEY = created.key
check('ключ створено (ebx_…, видно повністю)', KEY.startsWith('ebx_') && created.item.key === KEY && created.item.hint.endsWith(KEY.slice(-4)))
const listed = await siteApi.listKeys(who, new URL(`http://x/?networkId=${nid}`))
check('ключ у списку, його можна подивитись ще раз', listed.keys.length === 1 && listed.keys[0].key === KEY)
const denied = await siteApi.createKey({ user: member }, { networkId: nid, name: 'x' }).then(() => null, (e) => e.status)
check('учасник без правила — 403', denied === 403)

// без ключа / хибний / API вимкнено
check('без ключа — 401', (await get('/catalog', '')).status === 401)
check('хибний ключ — 401', (await get('/catalog', 'ebx_wrong')).status === 401)
const off = await get('/catalog')
check('API вимкнено — 403 API_DISABLED', off.status === 403 && off.body?.error?.code === 'API_DISABLED', off)

net = { ...net, api: { enabled: true, stock: 'exact' } }
await put('networks', net)

// залишки: p1 — 5 у Центрі, 1 на складі; v-s — 1 у Центрі; v-m — 0; p3 — немає
const setStock = async (productId, locationId, qty) => {
  const seq = await nextSeq(pool)
  await pool.query(
    'INSERT INTO stock (product_id, location_id, network_id, qty, seq) VALUES ($1, $2, $3, $4, $5) ON CONFLICT (product_id, location_id) DO UPDATE SET qty = EXCLUDED.qty, seq = EXCLUDED.seq',
    [productId, locationId, nid, qty, seq]
  )
}
await setStock('p1', 's1', 5)
await setStock('p1', 'w1', 1)
await setStock('v-s', 's1', 1)

const cat = await get('/catalog')
check('каталог 200', cat.status === 200, cat)
const cards = new Map((cat.body?.products ?? []).map((p) => [p.id, p]))
check('3 картки: звичайні p1, p3 і товар з варіантами vg1', cards.size === 3 && cards.has('p1') && cards.has('p3') && cards.has('vg1'), [...cards.keys()])
const p1 = cards.get('p1')
check('ціна в USD → ₴ за курсом мережі, original — як у картці', p1?.price?.amount === 1200 && p1.price.currency === 'UAH' && p1.price.original?.amount === 30 && p1.price.original.currency === 'USD', p1?.price)
check('без ціни закупівлі', !JSON.stringify(cat.body).includes('purchase') && !JSON.stringify(cat.body).includes('"cost"'))
check('штрихкод, артикул, одиниця', p1.barcode === '4820000000011' && p1.sku === 'TT-1' && p1.unit.name === 'шт')
check('група зі шляхом', p1.group?.path === 'Мопеди / Двигун', p1.group)
check('характеристики', p1.specs?.[0]?.name === 'Об’єм' && p1.specs[0].value === '110 см³')
check('фото: головне першим, постійна адреса', p1.photos?.[0]?.endsWith('/api/photos/' + 'b'.repeat(64)) && p1.photos.length === 2, p1.photos)
check('точна кількість: 6, є в наявності', p1.stock.quantity === 6 && p1.stock.status === 'in_stock', p1.stock)
check('по точках: Центр 5, Захід 0, Склад 1 (закінчується)', p1.stock.places.map((x) => `${x.id}:${x.quantity}:${x.status}`).join(',') === 's1:5:in_stock,s2:0:out_of_stock,w1:1:low_stock', p1.stock.places)
const vg = cards.get('vg1')
check('варіанти: S, потім M (порядок характеристики)', vg?.variants?.map((v) => v.id).join(',') === 'v-s,v-m', vg?.variants?.map((v) => v.id))
check('ціна товару з варіантами: від 1800 до 2100', vg.price?.from === 1800 && vg.price.to === 2100, vg.price)
check('назва без характеристик, options', vg.name === 'Шолом' && vg.options?.[0]?.values?.join('') === 'SML')
check('варіант: залишок і стан', vg.variants[0].stock.quantity === 1 && vg.variants[0].stock.status === 'low_stock' && vg.variants[1].stock.status === 'out_of_stock', vg.variants.map((v) => v.stock))
check('немає залишку — out_of_stock', cards.get('p3').stock.status === 'out_of_stock' && cards.get('p3').stock.quantity === 0)
check('«закінчується» — лише за «Мінімальним залишком» товару, окремого порогу немає', cards.get('vg1').stock.places.find((x) => x.id === 's1').status === 'low_stock' && !JSON.stringify(cat.body.network).includes('lowStockAt'), cards.get('vg1').stock)
check('мережа: точки й налаштування', cat.body.network?.places?.length === 3 && cat.body.network.settings.stock === 'exact')
check('групи деревом', cat.body.groups?.map((g) => g.path).join('|') === 'Мопеди|Мопеди / Двигун', cat.body.groups)
let cursor = cat.body.cursor
check('курсор', /^\d+\.[0-9a-z]+$/.test(cursor), cursor)

// одна картка за id варіанту, група
const one = await get('/products/v-m')
check('/products/<id варіанту> → уся картка', one.status === 200 && one.body.product?.id === 'vg1')
const byGroup = await get('/products?group=g1')
check('?group= з підгрупами', byGroup.body?.products?.map((p) => p.id).sort().join(',') === 'p1,vg1', byGroup.body?.products?.map((p) => p.id))
check('невідома адреса — 404', (await get('/nope')).status === 404)
check('POST — 405', (await get('/catalog', KEY, { method: 'POST' })).status === 405)
check('/changes без since — 400', (await get('/changes')).status === 400)

// зміни: продали p1 у Центрі (залишок) і перейменували p3
await setStock('p1', 's1', 4)
await put('products', { id: 'p3', networkId: nid, name: 'Свічка запалювання NGK', sku: 'SP-1', unit: 'pcs', salePrice: 120, saleCurrency: 'UAH', photos: [], specs: [] })
let ch = await get(`/changes?since=${encodeURIComponent(cursor)}`)
const changed = new Map((ch.body?.products ?? []).map((p) => [p.id, p]))
check('зміни: лише p1 (залишок 5) і p3 (назва)', changed.size === 2 && changed.get('p1')?.stock.quantity === 5 && changed.get('p3')?.name === 'Свічка запалювання NGK', ch.body)
cursor = ch.body.cursor
ch = await get(`/changes?since=${encodeURIComponent(cursor)}`)
check('нічого нового — порожньо', ch.body?.products?.length === 0 && ch.body.removed.length === 0, ch.body)

// режим «є / закінчується / немає» — змінились налаштування: resync, у каталозі без кількості
net = { ...net, api: { ...net.api, stock: 'status' } }
await put('networks', net)
ch = await get(`/changes?since=${encodeURIComponent(cursor)}`)
check('змінили налаштування — resync', ch.body?.resync === true, ch.body)
const status = await get('/catalog')
const sp1 = status.body.products.find((p) => p.id === 'p1')
check('«є / немає»: стан без кількості ніде', sp1.stock.status === 'in_stock' && !JSON.stringify(status.body.products).includes('"quantity"'), sp1.stock)
cursor = status.body.cursor

// зміна мережі, що сайту не важлива (напр. каси) — без resync
net = { ...net, cashSettings: { autoClose: true } }
await put('networks', net)
ch = await get(`/changes?since=${encodeURIComponent(cursor)}`)
check('інша зміна мережі — без resync', !ch.body?.resync && ch.body?.products?.length === 0, ch.body)

// вибрані точки й «лише в наявності»
net = { ...net, api: { ...net.api, stock: 'exact', places: ['s2'], onlyInStock: true } }
await put('networks', net)
const only = await get('/catalog')
check('лише Захід + лише наявне — карток немає', only.body.products.length === 0 && only.body.network.places.map((p) => p.id).join() === 's2', only.body)
net = { ...net, api: { ...net.api, places: 'all', onlyInStock: true } }
await put('networks', net)
const inStock = await get('/catalog')
check('лише в наявності: p1 і vg1 (лише варіант S)', inStock.body.products.map((p) => p.id).sort().join(',') === 'p1,vg1' && inStock.body.products.find((p) => p.id === 'vg1').variants.length === 1, inStock.body.products.map((p) => p.id))
cursor = inStock.body.cursor
await setStock('v-s', 's1', 0)
ch = await get(`/changes?since=${encodeURIComponent(cursor)}`)
check('закінчився — картка в removed', ch.body?.removed?.includes('vg1') && !ch.body.removed.includes('v-s'), ch.body)
cursor = ch.body.cursor

// замовлення з сайту
const post = (path, body) => get(path, KEY, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
const buyer = { name: 'Анна Коваль', phone: '+38 (067) 123-45-67' }
let res = await post('/orders', { customer: buyer, lines: [{ id: 'p1', qty: 2 }] })
check('замовлення вимкнено — 403 ORDERS_DISABLED', res.status === 403 && res.body?.error?.code === 'ORDERS_DISABLED', res)
net = { ...net, api: { ...net.api, orders: true } }
await put('networks', net)
const beforeOrders = (await get('/catalog')).body.cursor
check('увімкнули замовлення — без resync', !(await get(`/changes?since=${encodeURIComponent(beforeOrders)}`)).body?.resync)
res = await post('/orders', { customer: buyer, lines: [{ id: 'vg1', qty: 1 }] })
check('картка з варіантами замість варіанту — 400 VARIANT_REQUIRED', res.status === 400 && res.body?.error?.code === 'VARIANT_REQUIRED', res)
res = await post('/orders', { customer: { name: 'А' }, lines: [{ id: 'p1', qty: 1 }] })
check('без телефону — 400', res.status === 400)
res = await post('/orders', { customer: buyer, lines: [{ id: 'p1', qty: 2 }], delivery: { city: 'Київ', branch: 'НП №5' }, payment: 'cod', comment: 'Подзвоніть', externalId: 'site-1' })
const order = res.body?.order
check('замовлення створено: № 1, ціна з EBox (1200 ₴), магазин Центр', res.status === 201 && order?.number === 1 && order.total === 2400 && order.lines[0].price === 1200 && order.store?.id === 's1' && order.status === 'new', res.body)
const again = await post('/orders', { customer: buyer, lines: [{ id: 'p1', qty: 2 }], externalId: 'site-1' })
check('той самий externalId — те саме замовлення', again.body?.repeated === true && again.body.order.id === order.id)
const stored = (await pool.query("SELECT data FROM records WHERE collection = 'orders' AND id = $1", [order.id])).rows[0]?.data
check('у програмі: телефон 0671234567, доставка, оплата', stored?.customer?.phone === '0671234567' && stored.delivery === 'Київ, НП №5' && stored.payment === 'cod')
ch = await get(`/changes?since=${encodeURIComponent(beforeOrders)}`)
const p1res = ch.body?.products?.find((p) => p.id === 'p1')
check('резерв: у Центрі 4 − 2 = 2, сайт бачить стан замовлення', p1res?.stock.places.find((x) => x.id === 's1').quantity === 2 && ch.body.orders?.[0]?.status === 'new', ch.body)
check('GET /orders/<id>', (await get(`/orders/${order.id}`)).body?.order?.number === 1)
const afterNew = ch.body.cursor
// учасник без правила — не змінить; власник приймає
const memberPush = await sync.push({ user: member }, { ops: [{ opId: `o${op++}`, type: 'put', collection: 'orders', id: order.id, data: { ...stored, status: 'accepted' } }] }).catch((e) => e)
const memberStatus = (await pool.query("SELECT data->>'status' AS s FROM records WHERE collection = 'orders' AND id = $1", [order.id])).rows[0].s
check('учасник без правила «Замовлення з сайту» — не змінить', memberStatus === 'new', memberPush)
await put('orders', { ...stored, status: 'cancelled', cancelReason: 'Немає в наявності' })
ch = await get(`/changes?since=${encodeURIComponent(afterNew)}`)
check('скасували — сайт бачить «Скасоване» з причиною, резерв знято', ch.body?.orders?.[0]?.status === 'cancelled' && ch.body.orders[0].cancelReason === 'Немає в наявності' && ch.body.products.find((p) => p.id === 'p1')?.stock.places.find((x) => x.id === 's1').quantity === 4, ch.body)
cursor = ch.body.cursor

// покупці сайту — у «Покупцях» EBox
check('покупець — лише POST (не GET з телефоном в адресі)', (await get('/customer?phone=0671234567')).status === 405)
res = await post('/customer', { phone: '+380501112233' })
check('немає такого покупця — null', res.status === 200 && res.body.customer === null, res.body)
res = await post('/customer/save', { phone: '0501112233', lastName: 'Без імені' })
check('новому покупцю потрібне ім’я', res.status === 400)
res = await post('/customer/save', { phone: '0501112233', firstName: 'Олена', lastName: 'Сидоренко', email: 'Olena@Example.com' })
const site = res.body?.customer
check('покупця створено в «Покупцях»: ім’я, пошта (малими), без бонусної програми — bonus null', res.status === 200 && site?.firstName === 'Олена' && site.email === 'olena@example.com' && site.bonus === null, res.body)
const row = (await pool.query("SELECT data FROM records WHERE collection = 'customers' AND id = $1", [site.id])).rows[0]?.data
check('запис покупця мережі (phone 0501112233, source site)', row?.networkId === nid && row.phone === '0501112233' && row.source === 'site')
res = await post('/customer/save', { phone: '0501112233', email: 'не пошта' })
check('неправильна пошта — 400', res.status === 400)
res = await post('/customer/favorites', { phone: '0501112233', add: ['p3', 'vg1', 'p3'] })
check('улюблені: додали без повторів', res.body?.favorites?.join() === 'p3,vg1', res.body)
res = await post('/customer/favorites', { phone: '0501112233', remove: ['p3'] })
check('улюблені: прибрали', res.body?.favorites?.join() === 'vg1')
// програма змінює покупця (застарілий запис без favorites) — улюблені лишаються
await put('customers', { ...row, firstName: 'Олена', note: 'VIP' })
check('зміна в програмі не стирає улюблені', (await post('/customer', { phone: '0501112233' })).body.customer.favorites.join() === 'vg1')

// бонуси: програма ввімкнена, у покупця 100 бонусів (нараховує чек — тут записуємо прямо)
net = { ...net, bonusProgram: { enabled: true, type: 'percent', percent: 5 } }
await put('networks', net)
await pool.query("UPDATE records SET data = jsonb_set(data, '{bonus}', '100') WHERE collection = 'customers' AND id = $1", [site.id])
res = await post('/customer', { phone: '0501112233' })
check('бонуси видно: 100, вільних 100', res.body.customer.bonus?.balance === 100 && res.body.customer.bonus.available === 100, res.body.customer)
res = await post('/orders', { customer: { name: 'Олена', phone: '0501112233' }, lines: [{ id: 'p3', qty: 1 }], bonusSpend: 150 })
check('бонусів більше, ніж є — 409 BONUS_NOT_ENOUGH', res.status === 409 && res.body?.error?.code === 'BONUS_NOT_ENOUGH', res.body)
res = await post('/orders', { customer: { name: 'Олена', phone: '0501112233' }, lines: [{ id: 'p3', qty: 1 }], bonusSpend: 70 })
const bonusOrder = res.body?.order
check('замовлення з бонусами: 120 ₴, бонусами 70, до сплати 50', res.status === 201 && bonusOrder?.bonusSpend === 70 && bonusOrder.toPay === 50, res.body)
res = await post('/customer', { phone: '0501112233' })
check('резерв бонусів: вільних 30', res.body.customer.bonus.available === 30, res.body.customer.bonus)
res = await post('/orders', { customer: { name: 'Олена', phone: '0501112233' }, lines: [{ id: 'p3', qty: 1 }], bonusSpend: 40 })
check('друге замовлення не візьме зарезервовані бонуси', res.status === 409)
const history = await post('/customer/history', { phone: '0501112233' })
check('історія: замовлення покупця', history.status === 200 && history.body.orders.some((o) => o.id === bonusOrder.id) && Array.isArray(history.body.purchases), history.body)
const bonusRow = (await pool.query("SELECT data FROM records WHERE collection = 'orders' AND id = $1", [bonusOrder.id])).rows[0].data
await put('orders', { ...bonusRow, status: 'cancelled' })
check('скасували — бонуси знову вільні', (await post('/customer', { phone: '0501112233' })).body.customer.bonus.available === 100)
// адреси доставки в профілі
res = await post('/customer/addresses', { phone: '0501112233', add: { method: 'novaposhta', city: 'Київ' } })
check('адреса без відділення — 400', res.status === 400)
res = await post('/customer/addresses', { phone: '0501112233', add: { method: 'novaposhta', city: 'Київ', point: '№ 5' } })
const np = res.body?.addresses?.[0]
check('адреса додана й стала основною', res.status === 200 && np?.text === 'Нова пошта, Київ, № 5' && res.body.defaultAddressId === np.id, res.body)
res = await post('/customer/addresses', { phone: '0501112233', add: { method: 'courier', city: 'Львів', street: 'Городоцька', house: '10', apartment: '3' }, default: undefined })
const courier = res.body.addresses[1]
res = await post('/customer/addresses', { phone: '0501112233', default: courier.id })
check('основна — кур’єр', res.body.defaultAddressId === courier.id && courier.text === 'Кур’єр, Львів, Городоцька, буд. 10, кв. 3', res.body)
check('адреси в профілі покупця', (await post('/customer', { phone: '0501112233' })).body.customer.addresses.length === 2)
res = await post('/orders', { customer: { name: 'Олена', phone: '0501112233' }, lines: [{ id: 'p3', qty: 1 }], addressId: np.id, payment: 'cod' })
const addrRow = (await pool.query("SELECT data FROM records WHERE collection = 'orders' AND id = $1", [res.body.order.id])).rows[0].data
check('замовлення зі збереженою адресою', res.status === 201 && addrRow.delivery === 'Нова пошта, Київ, № 5' && addrRow.address?.id === np.id, addrRow)
check('чужа адреса — 404', (await post('/orders', { customer: { name: 'Анна', phone: buyer.phone }, lines: [{ id: 'p3', qty: 1 }], addressId: np.id })).status === 404)
await put('orders', { ...addrRow, status: 'cancelled' })
res = await post('/customer/addresses', { phone: '0501112233', remove: [courier.id] })
check('прибрали основну — основною стала інша', res.body.addresses.length === 1 && res.body.defaultAddressId === np.id)
// Нова пошта: ключ у EBox, сайт шукає міста й відділення через API EBox
const npBad = await novaposhta.saveKey(who, { networkId: nid, key: 'a'.repeat(32) }).then(() => null, (e) => e)
check('неправильний ключ Нової пошти — помилка з її текстом', npBad?.code === 'NP_ERROR' && /API key expired/.test(npBad.message), npBad?.message)
// ключ підключили до появи позначки (стара версія EBox) — позначка ставиться сама з першого запиту сайту
await pool.query("INSERT INTO np_keys (network_id, key_enc, hint) VALUES ($1, 'x', '••••0000')", [nid])
novaposhta.resetFlagChecks()
check('ключ без позначки — позначка ставиться сама', (await get('/network')).body.network.settings.novaposhta === true)
await novaposhta.deleteKey(who, { networkId: nid })
const beforeNp = (await get('/network')).body
check('без ключа — novaposhta: false', beforeNp.network.settings.novaposhta === false)
const npOk = await novaposhta.saveKey(who, { networkId: nid, key: 'f'.repeat(32) })
check('підключили ключ — сайт бачить novaposhta: true і resync', (await get('/network')).body.network.settings.novaposhta === true && (await get(`/changes?since=${encodeURIComponent(beforeNp.cursor)}`)).body.resync === true)
check('ключ Нової пошти збережено (видно лише ••••ffff)', npOk.connected && npOk.hint === '••••ffff')
check('учасник без правила — не бачить ключа', (await novaposhta.keyInfo({ user: member }, new URL(`http://x/?networkId=${nid}`)).then(() => 'ok', (e) => e.status)) === 403)
const keyRow = (await pool.query('SELECT key_enc FROM np_keys WHERE network_id = $1', [nid])).rows[0]
check('ключ у базі — зашифрований', keyRow && !keyRow.key_enc.includes('ffffffff'))
res = await get('/novaposhta/cities?q=' + encodeURIComponent('Київ'))
check('міста: Київ (ref)', res.status === 200 && res.body.cities[0]?.ref === '8d5a980d-391c-11dd-90d9-001a92567626' && res.body.cities[0].area === 'Київська', res.body)
check('запит міст — із ключем мережі', npCalls.some((c) => c.calledMethod === 'getCities' && c.apiKey === 'f'.repeat(32)))
res = await get('/novaposhta/warehouses?city=8d5a980d-391c-11dd-90d9-001a92567626&type=postomat')
check('поштомати міста', res.status === 200 && res.body.warehouses.length === 1 && res.body.warehouses[0].type === 'postomat' && res.body.warehouses[0].number === '7005', res.body)
check('відділення без city — 400', (await get('/novaposhta/warehouses?q=5')).status === 400)
res = await post('/customer/addresses', { phone: '0501112233', add: { method: 'novaposhta', city: 'Київ', cityRef: '8d5a980d-391c-11dd-90d9-001a92567626', point: 'Відділення №5', pointRef: '1ec09d88-e1c2-11e3-8c4a-0050568002cf' } })
check('адреса з ref Нової пошти', res.body.addresses.some((a) => a.pointRef === '1ec09d88-e1c2-11e3-8c4a-0050568002cf'))
res = await post('/customer/addresses', { phone: '0501112233', add: { method: 'novaposhta', city: 'Київ', point: '№ 7', recipient: 'Петро Іваненко', recipientPhone: '+38 (063) 555-44-33' } })
const forOther = res.body.addresses.find((a) => a.recipient === 'Петро Іваненко')
check('шаблон для іншої людини: телефон отримувача 0635554433', forOther?.recipientPhone === '0635554433' && forOther.text.endsWith('отримувач: Петро Іваненко +38 063 555 44 33'), forOther)
check('неправильний телефон отримувача — 400', (await post('/customer/addresses', { phone: '0501112233', add: { method: 'novaposhta', city: 'Київ', point: '№ 7', recipientPhone: '12345' } })).status === 400)
// ТТН автоматично: замовлення з доставкою Новою поштою прийняли — EBox створює накладну, скасували — видаляє
net = (await pool.query("SELECT data FROM records WHERE collection = 'networks' AND id = $1", [nid])).rows[0].data
net = { ...net, api: { ...net.api, np: { autoTtn: true, payment: 'card', senderCityRef: '8d5a980d-391c-11dd-90d9-001a92567626', senderCityName: 'Київ', senderPointRef: '1ec09d88-e1c2-11e3-8c4a-0050568002cf', senderPointName: 'Відділення №5' } } }
await put('networks', net)
const npAddr = (await post('/customer', { phone: '0501112233' })).body.customer.addresses.find((a) => a.pointRef)
res = await post('/orders', { customer: { name: 'Олена Сидоренко', phone: '0501112233' }, lines: [{ id: 'p3', qty: 2 }], addressId: npAddr.id, payment: 'cod', bonusSpend: 40 })
const npOrderId = res.body.order.id
let npOrder = (await pool.query("SELECT data FROM records WHERE collection = 'orders' AND id = $1", [npOrderId])).rows[0].data
// приймають — з посилкою (вага, розміри, опис)
await put('orders', { ...npOrder, status: 'accepted', parcel: { weight: 2, length: 30, width: 20, height: 10, description: 'Запчастини' } })
const waitOrder = async (test) => {
  for (let i = 0; i < 100; i++) {
    const o = (await pool.query("SELECT data FROM records WHERE collection = 'orders' AND id = $1", [npOrderId])).rows[0].data
    if (test(o)) return o
    await new Promise((r) => setTimeout(r, 30))
  }
  return null
}
npOrder = await waitOrder((o) => o.ttn?.number || o.ttnError)
check('прийняли — ТТН створено автоматично', npOrder?.ttn?.number === '20450000000001', npOrder?.ttnError ?? npOrder?.ttn)
const doc = npCalls.find((c) => c.modelName === 'InternetDocument' && c.calledMethod === 'save')?.methodProperties
check('ТТН: оголошена вартість — сума (240), післяплата — до сплати (200), доставку платить отримувач', doc?.Cost === '240' && doc.BackwardDeliveryData?.[0]?.RedeliveryString === '200' && doc.PayerType === 'Recipient' && !doc.AfterpaymentOnGoodsCost, doc)
check('ТТН: відділення відправки й отримувача, вага, розміри й опис посилки', doc?.SenderAddress === '1ec09d88-e1c2-11e3-8c4a-0050568002cf' && doc.RecipientAddress === npAddr.pointRef && doc.Weight === '2' && doc.Description === 'Запчастини' && doc.OptionsSeat?.[0]?.volumetricLength === '30' && doc.RecipientsPhone === '380501112233', doc)
check('сайт бачить номер ТТН', (await get(`/orders/${npOrderId}`)).body.order.ttn?.number === '20450000000001')
await put('orders', { ...npOrder, status: 'cancelled' })
npOrder = await waitOrder((o) => o.ttn?.deleted)
check('скасували — ТТН видалено в Новій пошті', npOrder?.ttn?.deleted === true && npCalls.some((c) => c.calledMethod === 'delete' && c.methodProperties.DocumentRefs === 'd0000000-0000-0000-0000-000000000001'))
// «Контроль оплати»
net = (await pool.query("SELECT data FROM records WHERE collection = 'networks' AND id = $1", [nid])).rows[0].data
await put('networks', { ...net, api: { ...net.api, np: { ...net.api.np, payment: 'control', autoTtn: false } } })
res = await post('/orders', { customer: { name: 'Олена Сидоренко', phone: '0501112233' }, lines: [{ id: 'p3', qty: 1 }], addressId: npAddr.id })
const manualId = res.body.order.id
const manual = await novaposhta.createTtnManually(who, { networkId: nid, orderId: manualId })
const doc2 = npCalls.filter((c) => c.modelName === 'InternetDocument' && c.calledMethod === 'save').at(-1).methodProperties
check('ТТН вручну, «Контроль оплати»: AfterpaymentOnGoodsCost = сума', manual.order.ttn?.number && doc2.AfterpaymentOnGoodsCost === '120' && !doc2.BackwardDeliveryData, doc2)
check('без посилки — ТТН однаково: мінімальна вага, без розмірів (зважать на пошті)', doc2.Weight === '0.1' && !doc2.OptionsSeat && doc2.Description === 'Товари', doc2)
net = (await pool.query("SELECT data FROM records WHERE collection = 'networks' AND id = $1", [nid])).rows[0].data
await novaposhta.deleteKey(who, { networkId: nid })
check('ключ відключено — novaposhta: false', !(await novaposhta.keyInfo(who, new URL(`http://x/?networkId=${nid}`))).connected && (await get('/network')).body.network.settings.novaposhta === false)
net = (await pool.query("SELECT data FROM records WHERE collection = 'networks' AND id = $1", [nid])).rows[0].data
cursor = (await get('/catalog')).body.cursor

// потік: перейменували товар — подія changes за долю секунди
const ac = new AbortController()
const events = []
const streamDone = (async () => {
  const res = await fetch(`${BASE}/stream?since=${encodeURIComponent(cursor)}`, { headers: { Authorization: `Bearer ${KEY}` }, signal: ac.signal })
  const decoder = new TextDecoder()
  let buffer = ''
  try {
    for await (const chunk of res.body) {
      buffer += decoder.decode(chunk, { stream: true })
      let end
      while ((end = buffer.indexOf('\n\n')) >= 0) {
        const block = buffer.slice(0, end)
        buffer = buffer.slice(end + 2)
        const event = /^event: (.+)$/m.exec(block)?.[1]
        const data = /^data: (.+)$/m.exec(block)?.[1]
        if (event) events.push({ event, data: data ? JSON.parse(data) : null, at: Date.now() })
      }
    }
  } catch {
    // закрили
  }
})()
const waitFor = async (fn, ms = 3000) => {
  const end = Date.now() + ms
  while (Date.now() < end) {
    const hit = fn()
    if (hit) return hit
    await new Promise((r) => setTimeout(r, 25))
  }
  return null
}
check('потік: ready', Boolean(await waitFor(() => events.find((e) => e.event === 'ready'))))
const before = Date.now()
await put('products', { ...simple, name: 'Головка циліндра 110cc TATA' })
const live = await waitFor(() => events.find((e) => e.event === 'changes' && e.data?.products?.some((p) => p.name === 'Головка циліндра 110cc TATA')))
check('потік: зміна прийшла наживо', Boolean(live), events)
if (live) check(`потік: швидко (${live.at - before} мс)`, live.at - before < 1500)
await del('products', 'p1')
const gone = await waitFor(() => events.find((e) => e.event === 'changes' && e.data?.removed?.includes('p1')))
check('потік: видалений товар — у removed', Boolean(gone), events.slice(-2))

// видалили ключ — потік закрито, запити 401
await siteApi.revokeKey(who, { networkId: nid, id: created.item.id })
await Promise.race([streamDone, new Promise((r) => setTimeout(r, 2000))])
check('видалений ключ — 401', (await get('/catalog')).status === 401)
ac.abort()

web.close()
npMock.close()
await pool.end()
await server.stop()
await db.close()
console.log(failed ? `\n${failed} перевірок НЕ пройдено` : '\nУсі перевірки API для сайту пройдено')
process.exit(failed ? 1 : 0)
