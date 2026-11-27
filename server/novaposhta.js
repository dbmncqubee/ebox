/**
 * Нова пошта (рішення власника 2026-11-26): ключ API мережі — у EBox (сайт його не бачить), сайт через API EBox шукає міста й
 * відділення / поштомати для адрес покупців. Далі — накладні (ТТН) із «Замовлень» (наступний крок).
 *
 * Ключ (з входом; власник або правило мережі «Сайт і API»):
 *   GET  /api/novaposhta/key?networkId=  → { connected, hint, checkedAt }
 *   POST /api/novaposhta/key             { networkId, key } — перевіряємо в Новій пошті й зберігаємо зашифрованим (KEP_SECRET)
 *   POST /api/novaposhta/key/delete      { networkId }
 * Для сайту (ключ API EBox; server/shop-api.js):
 *   GET /api/v1/novaposhta/cities?q=Київ                      → { cities: [{ ref, name, area, type }] }
 *   GET /api/v1/novaposhta/warehouses?city=<ref>&q=5&type=     → { warehouses: [{ ref, number, name, address, type, maxWeight }] }
 * Довідники Нової пошти змінюються рідко — відповіді кешуємо на 6 годин.
 *
 * Накладні (ТТН; налаштування network.api.np — src/lib/api-core.js npOf):
 *   замовлення з сайту з доставкою Новою поштою ПРИЙНЯЛИ — EBox сам створює ТТН (якщо ввімкнено autoTtn): відправник — з кабінету
 *   Нової пошти за ключем, відділення відправки — з налаштувань, отримувач — покупець (ім’я, телефон, місто й відділення з адреси),
 *   оголошена вартість — сума замовлення, післяплата — до сплати («Переказ на картку» чи «Контроль оплати»), доставку платить отримувач.
 *   Скасували — ТТН видаляємо. Не вдалося — замовлення має ttnError, у програмі «Створити ТТН» (POST /api/novaposhta/ttn).
 *   GET /api/novaposhta/lookup/cities|warehouses?networkId= — пошук для налаштувань (з входом).
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'

import { ApiError } from './auth.js'
import { loadNetwork, pool } from './db.js'
import { onOrdersPushed, writeServer } from './sync.js'
import { apiOf, npMissing } from '../src/lib/api-core.js'
import { normalizeParcel } from '../src/lib/orders-core.js'
import { normalizeRules } from '../src/lib/rules.js'

const NP_URL = process.env.NP_URL || 'https://api.novaposhta.ua/v2.0/json/'
const SECRET = process.env.KEP_SECRET || ''
const ENC_KEY = SECRET ? createHash('sha256').update(`ebox-novaposhta:${SECRET}`).digest() : null

// таблиця np_keys — у server/db.js (SCHEMA)

function seal(networkId, value) {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', ENC_KEY, iv)
  cipher.setAAD(Buffer.from(networkId))
  const body = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()])
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64')
}
function unseal(networkId, text) {
  try {
    const raw = Buffer.from(text, 'base64')
    const decipher = createDecipheriv('aes-256-gcm', ENC_KEY, raw.subarray(0, 12))
    decipher.setAAD(Buffer.from(networkId))
    decipher.setAuthTag(raw.subarray(12, 28))
    return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8')
  } catch {
    return null
  }
}

/** Запит до Нової пошти → data; помилка — ApiError з текстом Нової пошти. */
async function np(apiKey, modelName, calledMethod, methodProperties) {
  let res
  try {
    res = await fetch(NP_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ apiKey: apiKey ?? '', modelName, calledMethod, methodProperties }),
      signal: AbortSignal.timeout(8000),
    })
  } catch {
    throw new ApiError(502, 'Нова пошта не відповідає — спробуйте ще раз', { code: 'NP_UNAVAILABLE' })
  }
  const json = await res.json().catch(() => null)
  if (!json) throw new ApiError(502, 'Нова пошта відповіла незрозуміло', { code: 'NP_UNAVAILABLE' })
  if (!json.success) {
    const text = (json.errors ?? []).join('; ')
    // найчастіша помилка — ключ: англійською від Нової пошти, людині — по-нашому (текст Нової пошти — у дужках)
    const human = /api ?key/i.test(text) ? `Ключ Нової пошти недійсний або протермінований (${text})` : `Нова пошта: ${text || 'помилка'}`
    throw new ApiError(400, human, { code: 'NP_ERROR' })
  }
  return Array.isArray(json.data) ? json.data : []
}

/* ---------- ключ (з входом) ---------- */

async function requireRight(user, networkId) {
  const network = await loadNetwork(networkId)
  const owner = network.ownerId === user.id
  if (!owner && !(network.memberIds ?? []).includes(user.id)) throw new ApiError(403, 'Немає доступу до цієї мережі', { code: 'FORBIDDEN' })
  if (!owner && !normalizeRules(network.memberPermissions?.[user.id], network).network.api) throw new ApiError(403, 'Потрібне правило «Сайт і API»', { code: 'FORBIDDEN' })
  return network
}

export async function keyInfo({ user }, url) {
  const networkId = String(url.searchParams.get('networkId') ?? '')
  await requireRight(user, networkId)
  const row = (await pool.query('SELECT hint, checked_at FROM np_keys WHERE network_id = $1', [networkId])).rows[0]
  return { connected: Boolean(row), hint: row?.hint ?? null, checkedAt: row?.checked_at ?? null, storage: Boolean(ENC_KEY) }
}

export async function saveKey({ user }, body) {
  const networkId = String(body?.networkId ?? '')
  await requireRight(user, networkId)
  if (!ENC_KEY) throw new ApiError(503, 'Сховище ключів на сервері не налаштоване', { code: 'STORAGE_OFF' })
  const key = String(body?.key ?? '').trim()
  if (!/^[0-9a-f]{32}$/i.test(key)) throw new ApiError(400, 'Ключ Нової пошти — 32 символи (цифри й латинські a–f)', { code: 'BAD_REQUEST', field: 'key' })
  // справжній ключ? Нова пошта відповідає на нього (неправильний чи протермінований — помилка з її текстом)
  await np(key, 'Counterparty', 'getCounterparties', { CounterpartyProperty: 'Sender', Page: '1' })
  const hint = `••••${key.slice(-4)}`
  await pool.query(
    `INSERT INTO np_keys (network_id, key_enc, hint, checked_at, updated_by) VALUES ($1, $2, $3, now(), $4)
     ON CONFLICT (network_id) DO UPDATE SET key_enc = EXCLUDED.key_enc, hint = EXCLUDED.hint, checked_at = now(), updated_by = EXCLUDED.updated_by`,
    [networkId, seal(networkId, key), hint, user.id]
  )
  await markNetwork(networkId, true, user.id)
  flagChecked.delete(networkId)
  return { connected: true, hint, checkedAt: new Date().toISOString(), storage: true }
}

export async function deleteKey({ user }, body) {
  const networkId = String(body?.networkId ?? '')
  await requireRight(user, networkId)
  await pool.query('DELETE FROM np_keys WHERE network_id = $1', [networkId])
  await markNetwork(networkId, false, user.id)
  flagChecked.delete(networkId)
  return { connected: false, hint: null, checkedAt: null, storage: Boolean(ENC_KEY) }
}

/**
 * Позначка в мережі «Нову пошту підключено» (network.api.novaposhta; сам ключ — лише в np_keys): сайт бачить її в /network і отримує
 * resync — доставка з’являється чи зникає одразу (рішення власника 2026-11-26: без ключа — лише самовивіз).
 */
/**
 * Позначка в мережі не збігається з ключем (ключ підключили до появи позначки, чи її змінили вручну) — виправити.
 * Перевіряємо не частіше разу на хвилину для мережі. → мережа (свіжа, якщо змінили).
 */
const flagChecked = new Map()
/** Для самоперевірки: перевірити позначку з наступного запиту. */
export const resetFlagChecks = () => flagChecked.clear()
export async function syncFlag(network) {
  if (Date.now() - (flagChecked.get(network.id) ?? 0) < 60_000) return network
  flagChecked.set(network.id, Date.now())
  const has = Boolean((await pool.query('SELECT 1 FROM np_keys WHERE network_id = $1', [network.id])).rows[0])
  if (has === Boolean(network.api?.novaposhta)) return network
  await markNetwork(network.id, has, null)
  return loadNetwork(network.id)
}

async function markNetwork(networkId, on, userId) {
  const network = await loadNetwork(networkId)
  if (Boolean(network.api?.novaposhta) === on) return
  await writeServer([{ collection: 'networks', id: networkId, data: { ...network, api: { ...(network.api ?? {}), novaposhta: on } } }], userId)
}

/** Ключ мережі (для запитів) або null — довідники Нової пошти відповідають і без ключа. */
async function keyOf(networkId) {
  if (!ENC_KEY) return null
  const row = (await pool.query('SELECT key_enc FROM np_keys WHERE network_id = $1', [networkId])).rows[0]
  return row ? unseal(networkId, row.key_enc) : null
}

/* ---------- для сайту: міста й відділення ---------- */

const CACHE_MS = 6 * 60 * 60 * 1000
const cache = new Map()
async function cached(id, load) {
  const hit = cache.get(id)
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value
  const value = await load()
  cache.set(id, { at: Date.now(), value })
  if (cache.size > 5000) cache.delete(cache.keys().next().value)
  return value
}

const TYPES = { Branch: 'branch', Postomat: 'postomat', Store: 'store' }

/** Пошук міст і відділень для налаштувань (з входом): відділення відправки. */
export async function lookupCities({ user }, url) {
  const networkId = String(url.searchParams.get('networkId') ?? '')
  await requireRight(user, networkId)
  return cities(networkId, url)
}
export async function lookupWarehouses({ user }, url) {
  const networkId = String(url.searchParams.get('networkId') ?? '')
  await requireRight(user, networkId)
  return warehouses(networkId, url)
}

/* ---------- накладні (ТТН) ---------- */

const ttnBusy = new Set() // замовлення, для яких зараз створюємо чи видаляємо ТТН (не двічі)
const npDate = () => {
  const d = new Date(Date.now() + 3 * 60 * 60 * 1000) // день за Києвом (UTC+2/+3) — ТТН датується сьогоднішнім днем
  return `${String(d.getUTCDate()).padStart(2, '0')}.${String(d.getUTCMonth() + 1).padStart(2, '0')}.${d.getUTCFullYear()}`
}
const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100

async function loadOrder(id) {
  return (await pool.query("SELECT data FROM records WHERE collection = 'orders' AND id = $1 AND NOT deleted", [id])).rows[0]?.data ?? null
}
async function saveOrder(order, userId) {
  await writeServer([{ collection: 'orders', id: order.id, data: order }], userId)
}

/** Замовлення з доставкою Новою поштою, де є відділення з довідника. */
const isNpOrder = (o) => o?.address?.method === 'novaposhta'

/** Створити ТТН замовлення → замовлення з ttn (або з ttnError — тоді й кидаємо помилку). */
async function createTtn(network, order, byName) {
  const key = await keyOf(network.id)
  const cfg = apiOf(network).np
  const fail = async (message) => {
    const next = { ...order, ttnError: { message, at: new Date().toISOString() }, updatedAt: new Date().toISOString() }
    await saveOrder(next, null)
    throw new ApiError(409, message, { code: 'TTN_FAILED' })
  }
  if (!key) return fail('Ключ Нової пошти не підключено («Сайт і API» → «Нова пошта»)')
  if (npMissing(cfg)) return fail(`Для ТТН: ${npMissing(cfg)} («Сайт і API» → «Нова пошта»)`)
  if (!isNpOrder(order)) return fail('Замовлення не з доставкою Новою поштою')
  if (!order.address.cityRef || !order.address.pointRef) return fail('В адресі немає міста й відділення з довідника Нової пошти — виберіть їх на сайті')
  try {
    const [sender] = await np(key, 'Counterparty', 'getCounterparties', { CounterpartyProperty: 'Sender', Page: '1' })
    if (!sender?.Ref) return fail('У кабінеті Нової пошти немає відправника')
    const [contact] = await np(key, 'Counterparty', 'getCounterpartyContactPersons', { Ref: sender.Ref, Page: '1' })
    if (!contact?.Ref) return fail('У відправника в кабінеті Нової пошти немає контактної особи')
    const [first = '', ...rest] = String(order.customer?.name ?? '').trim().split(/\s+/)
    const phone = `38${order.customer?.phone ?? ''}`
    const [recipient] = await np(key, 'Counterparty', 'save', {
      FirstName: first,
      MiddleName: '',
      LastName: rest.join(' ') || first,
      Phone: phone,
      Email: '',
      CounterpartyType: 'PrivatePerson',
      CounterpartyProperty: 'Recipient',
    })
    const recipientContact = recipient?.ContactPerson?.data?.[0]?.Ref
    if (!recipient?.Ref || !recipientContact) return fail('Нова пошта не створила отримувача')
    const total = r2(order.total)
    const parcel = normalizeParcel(order.parcel)
    const toPay = r2((order.total ?? 0) - (order.bonusSpend ?? 0))
    const props = {
      PayerType: 'Recipient',
      PaymentMethod: 'Cash',
      DateTime: npDate(),
      CargoType: 'Parcel',
      // вага й опис — з посилки замовлення; не вказали — мінімальні (Нова пошта зважить у відділенні)
      Weight: String(parcel?.weight ?? 0.1),
      ServiceType: 'WarehouseWarehouse',
      SeatsAmount: '1',
      Description: parcel?.description || 'Товари',
      Cost: String(Math.max(1, Math.round(total))),
      CitySender: cfg.senderCityRef,
      Sender: sender.Ref,
      SenderAddress: cfg.senderPointRef,
      ContactSender: contact.Ref,
      SendersPhone: String(contact.Phones ?? '').replace(/\D/g, ''),
      CityRecipient: order.address.cityRef,
      Recipient: recipient.Ref,
      RecipientAddress: order.address.pointRef,
      ContactRecipient: recipientContact,
      RecipientsPhone: phone,
      // габарити — лише якщо їх вказали (інакше їх виміряють у відділенні)
      ...(parcel?.length
        ? {
            OptionsSeat: [
              {
                volumetricVolume: String(Math.round(((parcel.width * parcel.length * parcel.height) / 4000) * 100) / 100),
                volumetricWidth: String(parcel.width),
                volumetricLength: String(parcel.length),
                volumetricHeight: String(parcel.height),
                weight: String(parcel.weight ?? 0.1),
              },
            ],
          }
        : {}),
      // післяплата: до сплати (мінус бонуси); оплатили бонусами повністю — без неї
      ...(toPay > 0
        ? cfg.payment === 'control'
          ? { AfterpaymentOnGoodsCost: String(toPay) }
          : { BackwardDeliveryData: [{ PayerType: 'Recipient', CargoType: 'Money', RedeliveryString: String(toPay) }] }
        : {}),
    }
    const [doc] = await np(key, 'InternetDocument', 'save', props)
    if (!doc?.IntDocNumber) return fail('Нова пошта не повернула номер ТТН')
    const at = new Date().toISOString()
    const fresh = (await loadOrder(order.id)) ?? order
    const { ttnError: _e, ...rest2 } = fresh
    const next = {
      ...rest2,
      ttn: { number: doc.IntDocNumber, ref: doc.Ref, cost: Number(doc.CostOnSite) || null, estimate: doc.EstimatedDeliveryDate || null, cod: toPay > 0 ? toPay : 0, payment: cfg.payment, createdAt: at },
      history: [...(fresh.history ?? []), { at, by: byName, ttn: doc.IntDocNumber }],
      updatedAt: at,
    }
    await saveOrder(next, null)
    return next
  } catch (err) {
    if (err?.code === 'TTN_FAILED') throw err
    return fail(err?.message || 'Не вдалося створити ТТН')
  }
}

/** Видалити ТТН скасованого замовлення (у Новій пошті — лише ще не відправлену). */
async function deleteTtn(network, order, byName) {
  const key = await keyOf(network.id)
  if (!key || !order.ttn?.ref) return
  const at = new Date().toISOString()
  let note = null
  try {
    await np(key, 'InternetDocument', 'delete', { DocumentRefs: order.ttn.ref })
  } catch (err) {
    note = err?.message || 'Не вдалося видалити'
  }
  const fresh = (await loadOrder(order.id)) ?? order
  await saveOrder(
    {
      ...fresh,
      ttn: { ...fresh.ttn, deleted: !note, ...(note ? { deleteError: note } : {}) },
      history: [...(fresh.history ?? []), { at, by: byName, ttn: fresh.ttn.number, ttnDeleted: !note }],
      updatedAt: at,
    },
    null
  )
}

/** Після змін замовлень із програми: прийняли — створити ТТН (autoTtn), скасували — видалити. */
onOrdersPushed(async (ids) => {
  for (const id of ids) {
    if (ttnBusy.has(id)) continue
    const order = await loadOrder(id)
    if (!order || !isNpOrder(order)) continue
    const network = await loadNetwork(order.networkId).catch(() => null)
    if (!network) continue
    const wantCreate = order.status === 'accepted' && !order.ttn?.number && !order.ttnError && apiOf(network).np.autoTtn
    const wantDelete = order.status === 'cancelled' && order.ttn?.ref && !order.ttn.deleted && !order.ttn.deleteError
    if (!wantCreate && !wantDelete) continue
    ttnBusy.add(id)
    try {
      if (wantCreate) await createTtn(network, order, 'Автоматично').catch(() => {})
      else await deleteTtn(network, order, 'Автоматично')
    } finally {
      ttnBusy.delete(id)
    }
  }
})

/** POST /api/novaposhta/ttn { networkId, orderId } — створити ТТН вручну (або ще раз після помилки). */
export async function createTtnManually({ user }, body) {
  const network = await loadNetwork(String(body?.networkId ?? ''))
  const order = await loadOrder(String(body?.orderId ?? ''))
  if (!order || order.networkId !== network.id) throw new ApiError(404, 'Замовлення не знайдено', { code: 'NOT_FOUND' })
  const owner = network.ownerId === user.id
  if (!owner && !normalizeRules(network.memberPermissions?.[user.id], network).locations?.[order.storeId]?.orders) {
    throw new ApiError(403, 'Немає правила «Замовлення з сайту»', { code: 'FORBIDDEN' })
  }
  if (order.status !== 'new' && order.status !== 'accepted') throw new ApiError(409, 'ТТН — лише для відкритого замовлення', { code: 'BAD_STATUS' })
  if (order.ttn?.number && !order.ttn.deleted) return { order }
  if (ttnBusy.has(order.id)) throw new ApiError(409, 'ТТН уже створюється', { code: 'BUSY' })
  ttnBusy.add(order.id)
  try {
    const { ttnError: _e, ...clean } = order
    const name = [user.firstName, user.lastName].filter(Boolean).join(' ') || 'Власник'
    return { order: await createTtn(network, clean, name) }
  } finally {
    ttnBusy.delete(order.id)
  }
}


export async function cities(networkId, url) {
  const q = String(url.searchParams.get('q') ?? '').trim().slice(0, 60)
  if (q.length < 2) return { cities: [] }
  const key = await keyOf(networkId)
  const data = await cached(`c:${q.toLocaleLowerCase('uk')}`, () => np(key, 'Address', 'getCities', { FindByString: q, Limit: '20', Page: '1' }))
  return {
    cities: data.map((c) => ({ ref: c.Ref, name: c.Description, area: c.AreaDescription || null, type: c.SettlementTypeDescription || null })),
  }
}

export async function warehouses(networkId, url) {
  const city = String(url.searchParams.get('city') ?? '')
  if (!/^[0-9a-f-]{36}$/i.test(city)) throw new ApiError(400, 'Потрібен city — ref міста з /novaposhta/cities', { code: 'BAD_REQUEST', field: 'city' })
  const q = String(url.searchParams.get('q') ?? '').trim().slice(0, 60)
  const type = String(url.searchParams.get('type') ?? '')
  const key = await keyOf(networkId)
  // номер — точно (WarehouseId), текст — пошуком за назвою й адресою
  const props = { CityRef: city, Limit: '500', Page: '1', ...(/^\d+$/.test(q) ? { WarehouseId: q } : q ? { FindByString: q } : {}) }
  const data = await cached(`w:${city}:${q.toLocaleLowerCase('uk')}`, () => np(key, 'AddressGeneral', 'getWarehouses', props))
  const list = data
    .map((w) => ({
      ref: w.Ref,
      number: w.Number,
      name: w.Description,
      address: w.ShortAddress || null,
      type: TYPES[w.CategoryOfWarehouse] ?? 'branch',
      maxWeight: Number(w.PlaceMaxWeightAllowed) || null,
    }))
    .filter((w) => !type || w.type === type)
  return { warehouses: list.slice(0, 100) }
}
