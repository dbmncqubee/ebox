/**
 * ЛИШЕ ДЛЯ РОЗРОБКИ: імітація API EBox (той самий формат, що server/shop-api.js у EBox) — коли справжнє API вимкнене
 * чи треба перевірити зміни наживо. Кожні 6 с змінює залишок або ціну випадкового товару й шле подію в /stream.
 *   node dev/mock-ebox.mjs            (порт 8790, MOCK_STOCK=exact|status)
 */
import http from 'node:http'

const PORT = Number(process.env.MOCK_PORT) || 8790
const EXACT = (process.env.MOCK_STOCK || 'exact') === 'exact'
const ORIGIN = `http://localhost:${PORT}`

const places = [
  { id: 's1', type: 'store', name: 'Форсаж — Центр', address: 'вул. Соборна, 12' },
  { id: 's2', type: 'store', name: 'Форсаж — Лівий берег', address: 'просп. Миру, 40' },
  { id: 'w1', type: 'warehouse', name: 'Склад', address: null },
]
const groups = [
  { id: 'g1', name: 'Мопеди', parentId: null },
  { id: 'g2', name: 'Скутери', parentId: null },
  { id: 'g3', name: 'Запчастини', parentId: null },
  { id: 'g31', name: 'Двигун', parentId: 'g3' },
  { id: 'g32', name: 'Гальма', parentId: 'g3' },
  { id: 'g33', name: 'Електрика', parentId: 'g3' },
  { id: 'g4', name: 'Шини й диски', parentId: null },
  { id: 'g5', name: 'Екіпірування', parentId: null },
  { id: 'g51', name: 'Шоломи', parentId: 'g5' },
]
const byId = new Map(groups.map((g) => [g.id, g]))
const pathOf = (id) => {
  const n = []
  for (let g = byId.get(id); g; g = byId.get(g.parentId)) n.unshift(g.name)
  return n.join(' / ')
}
const groupsOut = groups.map((g) => ({ ...g, path: pathOf(g.id) })).sort((a, b) => a.path.localeCompare(b.path, 'uk'))
const groupRef = (id) => ({ id, name: byId.get(id).name, path: pathOf(id) })

let seed = 7
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647)
const photo = (n) => `${ORIGIN}/api/photos/${String(n).padStart(64, 'a')}`

const qtyState = new Map() // `${id}|${place}` → qty
const minState = new Map()
const status = (q, min) => (q <= 0 ? 'out_of_stock' : min > 0 && q <= min ? 'low_stock' : 'in_stock')
function stockOf(ids) {
  let total = 0
  let totalMin = 0
  const ps = places.map((p) => {
    const q = ids.reduce((s, id) => s + (qtyState.get(`${id}|${p.id}`) ?? 0), 0)
    const m = ids.reduce((s, id) => s + (minState.get(id) ?? 0), 0)
    total += q
    totalMin += m
    return { id: p.id, status: status(q, m), ...(EXACT ? { quantity: q } : {}) }
  })
  return { status: status(total, totalMin), ...(EXACT ? { quantity: total } : {}), places: ps }
}
function seedStock(id) {
  for (const p of places) qtyState.set(`${id}|${p.id}`, rnd() < 0.25 ? 0 : Math.floor(rnd() * 9))
  minState.set(id, rnd() < 0.5 ? 2 : 0)
}

const simple = [
  ['Мопед Alpha 110 RX', 'g1', 32900, 'ALP-110RX', [['Двигун', '110 см³, 4-тактний'], ['Коробка', 'механічна, 4 передачі'], ['Максимальна швидкість', '80 км/год'], ['Бак', '4 л']], 1],
  ['Мопед Delta 125 Sport', 'g1', 36500, 'DLT-125S', [['Двигун', '125 см³'], ['Гальма', 'дискове / барабанне'], ['Колеса', '17″']], 2],
  ['Мопед Viper Active 110', 'g1', 29900, 'VPR-A110', [['Двигун', '110 см³'], ['Стартер', 'електро + кік']], 3],
  ['Мопед Forte Alfa NEW 125', 'g1', 34800, 'FRT-AN125', [['Двигун', '125 см³'], ['Колір', 'чорний матовий']], null],
  ['Скутер Honda Dio AF-35', 'g2', 21500, 'HND-AF35', [['Двигун', '50 см³, 2-тактний'], ['Стан', 'з Японії, без пробігу по Україні']], 4],
  ['Скутер Yamaha Jog SA-36', 'g2', 19900, 'YMH-SA36', [['Двигун', '50 см³, 4-тактний'], ['Вага', '75 кг']], 5],
  ['Скутер Suzuki Lets 4', 'g2', 23700, 'SZK-L4', [['Двигун', '50 см³'], ['Інжектор', 'так']], 6],
  ['Свічка запалювання NGK C7HSA', 'g31', 145, 'NGK-C7HSA', [['Різьба', 'M10×1'], ['Гартівне число', '7']], 7],
  ['Поршнева група 139FMB 52,4 мм', 'g31', 1150, 'PG-139-524', [['Діаметр', '52,4 мм'], ['Палець', '13 мм']], 8],
  ['Карбюратор PZ-19', 'g31', 690, 'CRB-PZ19', [['Дифузор', '19 мм'], ['Для двигунів', '50–110 см³']], null],
  ['Ланцюг ГРМ 25H-84', 'g31', 320, 'CH-25H84', [['Ланок', '84']], 9],
  ['Колодки гальмівні дискові (пара)', 'g32', 260, 'BRK-D01', [['Матеріал', 'напівметал']], 10],
  ['Колодки барабанні 110×25', 'g32', 210, 'BRK-B110', [], null],
  ['Трос гальма заднього', 'g32', 95, 'CBL-RB', [['Довжина', '1950 мм']], null],
  ['Акумулятор 12V 5Ah гелевий', 'g33', 980, 'BAT-12-5G', [['Ємність', '5 А·год'], ['Тип', 'гелевий, необслуговуваний'], ['Розміри', '113×70×105 мм']], 11],
  ['Реле зарядки 4 контакти', 'g33', 175, 'RR-4P', [], null],
  ['Комутатор CDI 139QMB', 'g33', 240, 'CDI-139', [['Контактів', '5']], 12],
  ['Шина 3.00-10 Deli Tire', 'g4', 1250, 'DT-300-10', [['Розмір', '3.00-10'], ['Тип', 'безкамерна']], 13],
  ['Камера 2.75-17', 'g4', 260, 'TB-275-17', [['Розмір', '2.75-17']], null],
  ['Шина 2.75-17 Kenda K-270', 'g4', 1490, 'KND-K270', [['Розмір', '2.75-17'], ['Малюнок', 'ендуро']], 14],
  ['Мотоокуляри Ataki', 'g5', 450, 'ATK-GOG', [['Лінза', 'прозора, проти запотівання']], 15],
  ['Дощовик-костюм', 'g5', 720, 'RAIN-S', [], null],
  ['ПОРШНЕВИЙ КОМПЛЕКТ НА МОПЕД ACTIVE/ALPHA/DELTA 110 cc TATA', 'g4', 880, '2929', [['Вага', '650 г', 'Загальні'], ['Матеріал', 'Сталь/Алюміній', 'Загальні'], ['Висота поршня', '37 мм', 'Розміри'], ['Діаметр поршня', '52,3 мм', 'Розміри'], ['Діаметр пальця', '13 мм', 'Розміри'], ['Двигун', '152FMH', 'Сумісність'], ['Моделі', 'ACTIVE, ALPHA, DELTA', 'Сумісність'], ['Об’єм двигуна', '110 cc', 'Сумісність']], 16],
]

const cards = []
for (const [i, [name, gid, price, sku, specs, ph]] of simple.entries()) {
  const id = 'p' + (i + 1)
  seedStock(id)
  cards.push({ id, type: 'simple', name, sku, barcode: null, unit: { code: 'pcs', name: 'шт' }, group: groupRef(gid), priceRaw: price, specs: specs.map(([n, v, g]) => ({ group: g ?? null, name: n, value: v })), photos: ph ? [photo(ph), photo(ph + 40)] : [] })
}

function variantCard(id, base, gid, attrs, priceOf, specs, ph) {
  const combos = attrs.reduce((acc, a) => acc.flatMap((c) => a.values.map((v) => [...c, { name: a.name, value: v }])), [[]])
  const variants = combos.map((options, i) => {
    const vid = `${id}v${i + 1}`
    seedStock(vid)
    return { id: vid, name: `${base} ${options.map((o) => o.value).join(' ')}`, sku: `${id.toUpperCase()}-${i + 1}`, barcode: null, options, priceRaw: priceOf(options), photos: ph ? [photo(ph + i)] : [] }
  })
  cards.push({ id, type: 'variants', name: base, unit: { code: 'pcs', name: 'шт' }, group: groupRef(gid), specs: specs.map(([n, v, g]) => ({ group: g ?? null, name: n, value: v })), photos: ph ? [photo(ph)] : [], options: attrs, variants })
}
variantCard('vg1', 'Шолом відкритий Ataki OF-512', 'g51', [{ name: 'Колір', values: ['Чорний', 'Білий', 'Червоний'] }, { name: 'Розмір', values: ['S', 'M', 'L', 'XL'] }], (o) => (o[1].value === 'XL' ? 1890 : 1750), [['Тип', 'відкритий (open face)'], ['Візор', 'так'], ['Сертифікат', 'ECE 22.05']], 20)
variantCard('vg2', 'Рукавички Rider Pro', 'g5', [{ name: 'Розмір', values: ['M', 'L', 'XL'] }], () => 590, [['Матеріал', 'шкіра + текстиль']], 30)
variantCard('vg3', 'Дзеркала М8 (пара)', 'g3', [{ name: 'Різьба', values: ['права', 'ліва'] }], (o) => (o[0].value === 'ліва' ? 280 : 260), [], null)

function out(card) {
  const price = (raw) => ({ amount: raw, currency: 'UAH' })
  if (card.type === 'simple') {
    const { priceRaw, ...rest } = card
    return { ...rest, price: price(priceRaw), stock: stockOf([card.id]) }
  }
  const variants = card.variants.map(({ priceRaw, ...v }) => ({ ...v, price: price(priceRaw), stock: stockOf([v.id]) }))
  const amounts = variants.map((v) => v.price.amount)
  return { ...card, variants, price: { from: Math.min(...amounts), to: Math.max(...amounts), currency: 'UAH' }, stock: stockOf(card.variants.map((v) => v.id)) }
}

let seq = 100
const changeLog = [] // { seq, cardId, removed }
const cursor = () => `c${seq}`
const network = { id: 'n1', name: 'Форсаж', currency: 'UAH', places, settings: { stock: EXACT ? 'exact' : 'status', onlyInStock: false, novaposhta: process.env.MOCK_NP !== 'off' } }

const streams = new Set()
const orders = []
const customers = new Map()
const M = { novaposhta: 'Нова пошта', ukrposhta: 'Укрпошта', courier: 'Кур’єр', pickup: 'Самовивіз' }
const addrText = (a) => [M[a.method], a.city, ...(a.method === 'courier' ? [a.street, a.house && `буд. ${a.house}`, a.apartment && `кв. ${a.apartment}`] : [a.point]), a.recipient && `отримувач: ${a.recipient}`].filter(Boolean).join(', ')
function changesSince(since) {
  const from = Number(String(since ?? '').slice(1))
  if (!Number.isFinite(from) || from < 100) return { resync: true, cursor: cursor() }
  const ids = new Set(changeLog.filter((c) => c.seq > from).map((c) => c.cardId))
  const products = cards.filter((c) => ids.has(c.id)).map(out)
  return { products, removed: [], cursor: cursor() }
}

setInterval(() => {
  const card = cards[Math.floor(rnd() * cards.length)]
  const target = card.type === 'variants' ? card.variants[Math.floor(rnd() * card.variants.length)] : card
  if (rnd() < 0.8) {
    const key = `${target.id}|${places[Math.floor(rnd() * 2)].id}`
    qtyState.set(key, Math.max(0, (qtyState.get(key) ?? 0) + (rnd() < 0.5 ? -1 : 2)))
  } else target.priceRaw = Math.round(target.priceRaw * (rnd() < 0.5 ? 0.95 : 1.05))
  seq++
  changeLog.push({ seq, cardId: card.id })
  const payload = { products: [out(card)], removed: [], cursor: cursor() }
  for (const s of streams) s.write(`event: changes\ndata: ${JSON.stringify(payload)}\n\n`)
  console.log(`mock: зміна ${card.name}`)
}, 6000)

function svg(n) {
  const hue = (Number.parseInt(n.slice(-6), 16) * 47) % 360
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 800"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="hsl(${hue} 30% 88%)"/><stop offset="1" stop-color="hsl(${(hue + 40) % 360} 25% 70%)"/></linearGradient></defs><rect width="800" height="800" fill="url(#g)"/><circle cx="270" cy="520" r="110" fill="none" stroke="hsl(${hue} 20% 30%)" stroke-width="28"/><circle cx="560" cy="520" r="110" fill="none" stroke="hsl(${hue} 20% 30%)" stroke-width="28"/><path d="M270 520 L380 330 L520 330 L560 520 M380 330 L340 260 L290 260" fill="none" stroke="hsl(${hue} 20% 30%)" stroke-width="24" stroke-linecap="round" stroke-linejoin="round"/></svg>`
}

http
  .createServer((req, res) => {
    const url = new URL(req.url, ORIGIN)
    const json = (status, body) => {
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify(body))
    }
    if (url.pathname.startsWith('/api/photos/')) {
      res.writeHead(200, { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'public, max-age=31536000' })
      return res.end(svg(url.pathname.slice(12)))
    }
    if (!/^Bearer ebx_/.test(req.headers.authorization ?? '')) return json(401, { error: { code: 'UNAUTHORIZED', message: 'Потрібен ключ API' } })
    const p = url.pathname.replace(/^\/api\/v1/, '')
    if (p === '/novaposhta/cities') {
      const q = (url.searchParams.get('q') ?? '').toLowerCase()
      const all = [
        { ref: 'city-lozova-000001', name: 'Лозова', area: 'Харківська', type: 'місто' },
        { ref: 'city-lviv-00000001', name: 'Львів', area: 'Львівська', type: 'місто' },
        { ref: 'city-kharkiv-00001', name: 'Харків', area: 'Харківська', type: 'місто' },
        { ref: 'city-lozivka-00001', name: 'Лозівка', area: 'Вінницька', type: 'село' },
      ]
      return json(200, { cities: all.filter((c) => c.name.toLowerCase().startsWith(q)) })
    }
    if (p === '/novaposhta/warehouses') {
      const city = url.searchParams.get('city')
      if (!city) return json(400, { error: { code: 'BAD_REQUEST', message: 'Потрібне місто' } })
      const list = Array.from({ length: 12 }, (_, i) => ({ ref: `${city}-w${i + 1}`, number: String(i + 1), name: i === 11 ? `Поштомат №${i + 1}: вул. Центральна, ${i + 3}` : `Відділення №${i + 1} (до 30 кг): вул. Шевченка, ${i * 2 + 1}`, address: `вул. Шевченка, ${i * 2 + 1}`, type: i === 11 ? 'postomat' : 'branch', maxWeight: 30 }))
      return json(200, { warehouses: list })
    }
    if (p.startsWith('/customer') && req.method === 'POST') {
      let raw = ''
      req.on('data', (c) => (raw += c))
      req.on('end', () => {
        const body = JSON.parse(raw || '{}')
        const phone = String(body.phone ?? '').replace(/\D/g, '').slice(-10).padStart(10, '0')
        let c = customers.get(phone) ?? null
        const out = (x) => (x ? { ...x, bonus: { balance: x.bonusBalance, available: x.bonusBalance - orders.filter((o) => o.phone === phone && o.status === 'new').reduce((s, o) => s + (o.bonusSpend ?? 0), 0) }, addresses: x.addresses.map((a) => ({ ...a, text: addrText(a) })) } : null)
        if (p === '/customer') return json(200, { customer: out(c) })
        if (p === '/customer/save') {
          if (!c && !body.firstName) return json(400, { error: { code: 'BAD_REQUEST', message: 'Новому покупцю потрібне ім’я (firstName)' } })
          if (body.email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(body.email)) return json(400, { error: { code: 'BAD_REQUEST', message: 'Неправильна адреса пошти' } })
          c ??= { id: 'c' + phone, phone, firstName: '', lastName: '', email: null, bonusBalance: 120, favorites: [], addresses: [], defaultAddressId: null, createdAt: new Date().toISOString() }
          for (const k of ['firstName', 'lastName']) if (body[k] != null) c[k] = body[k]
          if (body.email != null) c.email = body.email || null
          customers.set(phone, c)
          return json(200, { customer: out(c) })
        }
        if (!c) return json(404, { error: { code: 'NOT_FOUND', message: 'Покупця з таким номером немає — спершу POST /customer/save' } })
        if (p === '/customer/favorites') {
          c.favorites = [...new Set([...(body.add ?? []), ...c.favorites])].filter((id) => !(body.remove ?? []).includes(id))
          return json(200, { favorites: c.favorites })
        }
        if (p === '/customer/addresses') {
          if (body.add) {
            const a = body.add
            if (a.method !== 'pickup' && !a.city) return json(400, { error: { code: 'BAD_REQUEST', message: 'Вкажіть місто' } })
            if (a.method === 'courier' && (!a.street || !a.house)) return json(400, { error: { code: 'BAD_REQUEST', message: 'Для кур’єра — вулиця й будинок' } })
            if (['novaposhta', 'ukrposhta'].includes(a.method) && !a.point) return json(400, { error: { code: 'BAD_REQUEST', message: 'Вкажіть відділення чи поштомат' } })
            const id = 'a' + Math.random().toString(16).slice(2, 8)
            c.addresses.push({ ...a, id })
            c.defaultAddressId ??= id
          }
          if (body.update) c.addresses = c.addresses.map((a) => (a.id === body.update.id ? { ...body.update } : a))
          if (body.remove) c.addresses = c.addresses.filter((a) => !body.remove.includes(a.id))
          if (body.default) c.defaultAddressId = body.default
          if (!c.addresses.some((a) => a.id === c.defaultAddressId)) c.defaultAddressId = c.addresses[0]?.id ?? null
          return json(200, { addresses: c.addresses.map((a) => ({ ...a, text: addrText(a) })), defaultAddressId: c.defaultAddressId })
        }
        if (p === '/customer/history') {
          return json(200, {
            orders: orders.filter((o) => o.phone === phone),
            purchases: [{ id: 'r1', type: 'sale', number: 512, at: '2026-11-20T10:15:00.000Z', total: 1450, store: { id: 's1', name: places[0].name }, bonus: { accrued: 14.5, spent: 0 }, lines: [{ id: 'p8', name: 'Свічка запалювання NGK C7HSA', qty: 2, price: 145, discount: 0 }, { id: 'p15', name: 'Акумулятор 12V 5Ah гелевий', qty: 1, price: 1160, discount: 0 }] }],
          })
        }
        json(404, { error: { code: 'NOT_FOUND', message: 'Немає такої адреси' } })
      })
      return
    }
    if (p === '/orders' && req.method === 'POST') {
      let raw = ''
      req.on('data', (c) => (raw += c))
      req.on('end', () => {
        const body = JSON.parse(raw || '{}')
        if (process.env.MOCK_ORDERS === 'off') return json(403, { error: { code: 'ORDERS_DISABLED', message: 'Замовлення з сайту вимкнено в EBox' } })
        const dup = orders.find((o) => o.externalId && o.externalId === body.externalId)
        if (dup) return json(200, { order: dup, shortage: [], repeated: true })
        const all = new Map(cards.flatMap((c) => (c.type === 'variants' ? c.variants.map((v) => [v.id, { ...v, name: v.name }]) : [[c.id, c]])))
        const lines = body.lines.map((l) => ({ id: l.id, name: all.get(l.id)?.name ?? l.id, qty: l.qty, price: all.get(l.id)?.priceRaw ?? 0 }))
        const now = new Date().toISOString()
        const phone = String(body.customer?.phone ?? '').replace(/D/g, '').slice(-10).padStart(10, '0')
        const cust = customers.get(phone)
        const addr = body.addressId ? cust?.addresses.find((a) => a.id === body.addressId) : null
        if (body.addressId && !addr) return json(404, { error: { code: 'NOT_FOUND', message: 'Такої адреси в покупця немає (addressId)' } })
        const tot = lines.reduce((s, l) => s + l.price * l.qty, 0)
        const bonusSpend = Number(body.bonusSpend) || 0
        if (bonusSpend > (cust?.bonusBalance ?? 0)) return json(409, { error: { code: 'BONUS_NOT_ENOUGH', message: `Можна списати не більше ${cust?.bonusBalance ?? 0} бонусів` } })
        const order = { id: 'o' + Math.random().toString(16).slice(2, 14), phone, bonusSpend, toPay: tot - bonusSpend, delivery: addr ? addrText(addr) : Object.values(body.delivery ?? {}).filter(Boolean).join(', '), number: orders.length + 17, externalId: body.externalId ?? null, status: 'new', statusText: 'Нове', total: tot, lines, store: { id: 's1', name: places[0].name, address: places[0].address }, receipt: null, cancelReason: null, ttn: addr ? { number: '20450' + String(Date.now()).slice(-9), estimate: '2026-11-29' } : null, createdAt: now, updatedAt: now }
        orders.push(order)
        console.log('mock: замовлення', order.number, JSON.stringify(body.customer), JSON.stringify(body.delivery), body.payment)
        json(201, { order, shortage: [] })
      })
      return
    }
    if (p.startsWith('/orders/')) {
      const o = orders.find((x) => x.id === p.slice(8))
      return o ? json(200, { order: o }) : json(404, { error: { code: 'NOT_FOUND', message: 'Замовлення немає' } })
    }
    if (p === '/catalog') return json(200, { network, groups: groupsOut, products: cards.map(out), cursor: cursor() })
    if (p === '/changes') return json(200, changesSince(url.searchParams.get('since')))
    if (p === '/stream') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' })
      res.write(`retry: 3000\n\nevent: ready\ndata: ${JSON.stringify({ cursor: cursor() })}\n\n`)
      streams.add(res)
      const ping = setInterval(() => res.write(`event: ping\ndata: {}\n\n`), 25000)
      req.on('close', () => (streams.delete(res), clearInterval(ping)))
      return
    }
    json(404, { error: { code: 'NOT_FOUND', message: 'Немає такої адреси' } })
  })
  .listen(PORT, () => console.log(`mock EBox API: ${ORIGIN}/api/v1 (залишок: ${EXACT ? 'точна кількість' : 'стан'})`))
