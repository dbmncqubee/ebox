/**
 * Перевірка API інтернет-магазину на ЦЬОМУ комп’ютері (PGlite у пам’яті + server.js на 8299, Railway не зачіпається):
 * ключ (створити / без ключа 401 / відкликати), вимкнено → 403, /catalog (ціни в ₴ і у валюті, залишок «уся мережа» /
 * одна точка, «лише в наявності», групи, фото), /changes (лише змінене, removed, resync після зміни налаштувань);
 * замовлення (права ключа, ціни з EBox, повтор, резерв, синхронізація в програму, скасування), бонуси за телефоном, журнал.
 * Запуск: node scripts/shop-selftest-local.mjs
 */
import { spawn } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { PGlite } from '@electric-sql/pglite'
import { PGLiteSocketServer } from '@electric-sql/pglite-socket'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const DB_PORT = 55441
const PORT = 8299
const BASE = `http://localhost:${PORT}`
const db = await PGlite.create()
const sockets = new PGLiteSocketServer({ db, port: DB_PORT, host: '127.0.0.1', maxConnections: 30 })
await sockets.start()
const server = spawn(process.execPath, ['server.js'], {
  cwd: root,
  env: { ...process.env, KEP_SECRET: 'selftest-secret-only-for-local-check', PORT: String(PORT), DATABASE_URL: `postgres://postgres:postgres@127.0.0.1:${DB_PORT}/postgres` },
  stdio: ['ignore', 'ignore', 'inherit'],
})
let failed = 0
const check = (name, ok, extra = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${!ok && extra ? ' — ' + extra : ''}`)
}
const call = async (method, p, body, token, key) => {
  const res = await fetch(BASE + p, {
    method,
    headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(key ? { Authorization: `Bearer ${key}` } : {}), 'Accept-Encoding': 'gzip' },
    body: body ? JSON.stringify(body) : undefined,
  })
  let json = null
  try {
    json = await res.json()
  } catch {}
  return { status: res.status, json }
}

try {
  for (let i = 0; i < 60; i++) {
    try {
      await fetch(BASE + '/api/health')
      break
    } catch {
      await new Promise((r) => setTimeout(r, 300))
    }
  }
  await new Promise((r) => setTimeout(r, 1500))
  const reg = (await call('POST', '/api/auth/register', { lastName: 'Тест', firstName: 'Магазин', email: `shop${Date.now()}@t.test`, password: 'Test12345!' })).json
  const T = reg.token
  const N = 'nshop1', S1 = 'sshop1', S2 = 'sshop2', W = 'wshop1'
  let op = 0
  const put = (collection, id, data) => ({ opId: `o${op++}`, type: 'put', collection, id, data })
  const network = (shop) => ({
    id: N, ownerId: reg.user.id, memberIds: [], name: 'Тест',
    stores: [{ id: S1, name: 'Садова' }, { id: S2, name: 'Центр' }], warehouses: [{ id: W, name: 'Склад' }],
    currencies: [{ code: 'USD', kind: 'fiat', rateMode: 'manual', manualRate: 40 }],
    rounding: { priceStep: 1, priceMode: 'up' },
    productGroups: [{ id: 'g1', name: 'Мотоблоки' }, { id: 'g2', name: 'Запчастини', parentId: 'g1' }, { id: 'g3', name: 'Інше' }],
    shop,
  })
  await call('POST', '/api/sync/push', {
    ops: [
      put('networks', N, network({ enabled: true, stockFrom: 'all', price: 'uah', show: 'all' })),
      put('products', 'p1', { id: 'p1', networkId: N, name: 'Свічка', salePrice: 2.5, saleCurrency: 'USD', purchasePrice: 1, purchaseCurrency: 'USD', groupId: 'g2', photos: ['ph:' + 'a'.repeat(64)] }),
      put('products', 'p2', { id: 'p2', networkId: N, name: 'Фільтр', salePrice: 120, saleCurrency: 'UAH', groupId: 'g3', photos: [] }),
      put('products', 'p3', { id: 'p3', networkId: N, name: 'Шолом S', salePrice: 1000, saleCurrency: 'UAH', photos: [], variant: { groupId: 'vg', base: 'Шолом', options: [{ name: 'Розмір', value: 'S' }] } }),
    ],
  }, T)
  const stock = (productId, locationId, delta) => ({ opId: `s${op++}`, type: 'stock', networkId: N, productId, locationId, delta })
  await call('POST', '/api/sync/push', { ops: [stock('p1', S1, 3), stock('p1', W, 10), stock('p3', S2, 2)] }, T)

  const created = await call('POST', '/api/shop/keys', { networkId: N, name: 'Сайт' }, T)
  const KEY = created.json?.key
  check('ключ створено (повний один раз)', created.status === 200 && /^ebx_live_/.test(KEY ?? ''))
  const listed = await call('GET', `/api/shop/keys?networkId=${N}`, null, T)
  check('у списку — підказка й повний ключ (його можна подивитись і скопіювати)', listed.json?.keys?.length === 1 && listed.json.keys[0].key === KEY && listed.json.keys[0].hint.endsWith(KEY.slice(-4)))
  check('чужий без входу ключів не бачить', (await call('GET', `/api/shop/keys?networkId=${N}`)).status === 401)
  check('без ключа — 401', (await call('GET', '/api/v1/catalog')).status === 401)
  check('чужий ключ — 401', (await call('GET', '/api/v1/catalog', null, null, 'ebx_live_wrong')).status === 401)

  let cat = await call('GET', '/api/v1/catalog', null, null, KEY)
  const byId = (list, id) => list.find((x) => x.id === id)
  check('каталог: 3 товари', cat.status === 200 && cat.json.items.length === 3, JSON.stringify(cat.json).slice(0, 200))
  check('ціна USD → ₴ за курсом і заокругленням (2,5 × 40 = 100)', byId(cat.json.items, 'p1')?.price.amount === 100 && byId(cat.json.items, 'p1')?.price.currency === 'UAH')
  check('залишок «уся мережа» = 3 + 10', byId(cat.json.items, 'p1')?.stock === 13)
  check('немає ціни закупівлі', !JSON.stringify(cat.json).includes('purchase'))
  check('фото — посилання', byId(cat.json.items, 'p1')?.photos[0]?.endsWith('/api/photos/' + 'a'.repeat(64)))
  check('група з шляхом', byId(cat.json.items, 'p1')?.group?.path === 'Мотоблоки / Запчастини')
  check('варіант', byId(cat.json.items, 'p3')?.variant?.options?.[0]?.value === 'S')
  const cursor = cat.json.cursor

  await call('POST', '/api/sync/push', { ops: [stock('p1', S1, -1)] }, T)
  let ch = await call('GET', `/api/v1/changes?since=${cursor}`, null, null, KEY)
  check('зміни: лише проданий товар, залишок 12', ch.json?.items?.length === 1 && ch.json.items[0].id === 'p1' && ch.json.items[0].stock === 12, JSON.stringify(ch.json))
  const empty = await call('GET', `/api/v1/changes?since=${ch.json.cursor}`, null, null, KEY)
  check('без змін — порожньо', empty.json?.items?.length === 0 && empty.json.removed.length === 0)

  await call('POST', '/api/sync/push', { ops: [put('networks', N, network({ enabled: true, stockFrom: S2, price: 'currency', show: 'instock' }))] }, T)
  check('змінились налаштування → resync', (await call('GET', `/api/v1/changes?since=${ch.json.cursor}`, null, null, KEY)).json?.resync === true)
  cat = await call('GET', '/api/v1/catalog', null, null, KEY)
  check('лише точка «Центр» + лише в наявності → один товар', cat.json.items.length === 1 && cat.json.items[0].id === 'p3' && cat.json.items[0].stock === 2, JSON.stringify(cat.json.items))
  check('ціна у валюті товару', cat.json.items[0].price.currency === 'UAH' && cat.json.settings.stockFrom.name === 'Центр')

  await call('POST', '/api/sync/push', { ops: [put('networks', N, network({ enabled: true, stockFrom: 'all', price: 'uah', show: 'groups', groups: ['g1'] }))] }, T)
  cat = await call('GET', '/api/v1/catalog', null, null, KEY)
  check('вибрана група разом з підгрупами', cat.json.items.length === 1 && cat.json.items[0].id === 'p1', JSON.stringify(cat.json.items.map((i) => i.id)))

  await call('POST', '/api/sync/push', { ops: [put('networks', N, network({ enabled: false }))] }, T)
  check('вимкнено → 403', (await call('GET', '/api/v1/catalog', null, null, KEY)).status === 403)
  await call('POST', '/api/sync/push', { ops: [put('networks', N, network({ enabled: true }))] }, T)

  // ---- замовлення й бонуси (етап 3) ----
  const order = { customer: { name: 'Олена', phone: '+38 (067) 123-45-67' }, lines: [{ id: 'p1', qty: 2 }, { id: 'nope', qty: 1 }], comment: 'Нова пошта 5', useBonus: true, externalId: 'site-1' }
  check('ключ «лише каталог» — замовлення 403', (await call('POST', '/api/v1/orders', order, null, KEY)).status === 403)
  check('сайт бачить, що замовлень немає', (await call('GET', '/api/v1/catalog', null, null, KEY)).json?.settings?.orders === false)
  const rights = await call('POST', '/api/shop/keys/rights', { networkId: N, id: created.json.item.id, rights: 'catalog+orders' }, T)
  check('права ключа змінено на «Каталог, замовлення й бонуси»', rights.json?.item?.rights === 'catalog+orders')
  await call('POST', '/api/sync/push', { ops: [put('networks', N, { ...network({ enabled: true }), bonusProgram: { enabled: true, type: 'percent', percent: 5 } })] }, T)
  cat = await call('GET', '/api/v1/catalog', null, null, KEY)
  const cur2 = cat.json.cursor
  check('сайт бачить бонусну програму й право на замовлення', cat.json.settings.orders === true && cat.json.settings.bonus?.percent === 5)
  check('без телефону — 400', (await call('POST', '/api/v1/orders', { ...order, customer: { name: 'X', phone: '123' } }, null, KEY)).status === 400)
  const made = await call('POST', '/api/v1/orders', order, null, KEY)
  check('замовлення прийнято: № 1, ціна з EBox, невідомий товар окремо', made.status === 200 && made.json.number === 1 && made.json.total === 200 && made.json.missing?.[0] === 'nope' && made.json.status === 'new', JSON.stringify(made.json))
  check('бонуси за замовлення (5% від 200)', made.json.bonus?.willAccrue === 10)
  const again = await call('POST', '/api/v1/orders', order, null, KEY)
  check('повтор з тим самим externalId не задвоює', again.json?.id === made.json.id)
  ch = await call('GET', `/api/v1/changes?since=${cur2}`, null, null, KEY)
  check('резерв: сайт бачить 12 − 2 = 10', byId(ch.json?.items ?? [], 'p1')?.stock === 10, JSON.stringify(ch.json))
  const st = await call('GET', `/api/v1/orders/${made.json.id}`, null, null, KEY)
  check('стан замовлення', st.json?.statusText === 'Нове')
  const pulled = (await call('GET', '/api/sync?since=0', null, T)).json
  const rec = pulled.records.find((r) => r.collection === 'orders')
  check('замовлення приходить у програму (синхронізація) з магазином «Садова» (там товар)', rec?.data?.customer?.phone === '0671234567' && rec.data.storeId === S1 && rec.data.useBonus === true, JSON.stringify(rec?.data ?? null).slice(0, 300))
  await call('POST', '/api/sync/push', { ops: [put('orders', rec.id, { ...rec.data, status: 'cancelled' })] }, T)
  cat = await call('GET', '/api/v1/catalog', null, null, KEY)
  check('скасовано — резерв знято (12)', byId(cat.json.items, 'p1')?.stock === 12)
  await call('POST', '/api/sync/push', { ops: [put('customers', 'c1', { id: 'c1', networkId: N, phone: '0671234567', firstName: 'Олена', bonus: 37.5 })] }, T)
  const bonus = await call('GET', '/api/v1/bonus?phone=0671234567', null, null, KEY)
  check('бонуси покупця за телефоном', bonus.json?.balance === 37.5 && bonus.json.customer === true)
  check('незнайомий номер — 0 бонусів', (await call('GET', '/api/v1/bonus?phone=0501112233', null, null, KEY)).json?.balance === 0)
  const journal = await call('GET', `/api/journal?networkId=${N}`, null, T)
  check('у журналі — нове й скасоване замовлення', JSON.stringify(journal.json ?? {}).includes('Нове замовлення з сайту № 1') && JSON.stringify(journal.json ?? {}).includes('Скасував замовлення № 1'), JSON.stringify(journal.json ?? {}).slice(0, 300))

  await call('POST', '/api/shop/keys/revoke', { networkId: N, id: created.json.item.id }, T)
  check('відкликаний ключ — 401', (await call('GET', '/api/v1/catalog', null, null, KEY)).status === 401)
} catch (err) {
  failed++
  console.error(err)
}
server.kill()
await sockets.stop()
await db.close()
console.log(failed ? `\n${failed} перевірок не пройшло` : '\nУсе гаразд')
process.exit(failed ? 1 : 0)
