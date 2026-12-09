/**
 * Назви товару за штрихкодом з інших мереж — лише підказка при створенні товару (власник 2026-12-09: «если такой шрихкод
 * в базе уже есть можно выбрать название товара как называют этот товар другие пользователи… не обязательно выбирать»;
 * «глобальные шрихкоды не будут работать конкретная сеть и конкретный магазин»).
 *
 * Що НЕ робить: не створює й не змінює товари, не з’єднує мережі, не впливає на пошук штрихкоду на касі — товари кожної
 * мережі лишаються її власними. Назад іде ЛИШЕ назва (без цін, залишків, постачальників, груп, фото).
 *
 * Щоб не «засвітити» чужу назву: назва показується, коли так товар називають щонайменше BARCODE_MIN_NETWORKS різних
 * мереж (за замовчуванням 2), не рахуючи мережі, що питає. Внутрішні штрихкоди (EAN-13 і EAN-8 з «2…» — вагові й власні
 * етикетки магазину) не беруть участі: у різних магазинах той самий такий код — різні товари.
 *
 * Мережа може не ділитися (власник 2026-12-09: «делиться можно выключить и включить»): network.shareProductNames === false —
 * назви її товарів не потрапляють у підказки інших. Підказки для себе вона бачить і далі.
 */
import { ApiError } from './auth.js'
import { loadNetwork, pool } from './db.js'

const minEnv = Number(process.env.BARCODE_MIN_NETWORKS)
export const BARCODE_MIN_NETWORKS = Number.isInteger(minEnv) && minEnv >= 1 ? minEnv : 2
const LIMIT = 5

// назви «однакові», якщо збігаються без регістру й зайвих пробілів; показуємо найчастіший запис назви.
// Мережі, що не діляться (shareProductNames = false) чи видалені, — не рахуються
export const NAMES_SQL = `WITH named AS (
  SELECT data->>'networkId' AS net, btrim(regexp_replace(data->>'name', '\\s+', ' ', 'g')) AS name
    FROM records
   WHERE collection = 'products' AND NOT deleted AND data->>'code' = $1 AND data->>'networkId' <> $2
     AND coalesce(btrim(data->>'name'), '') <> ''
     AND NOT EXISTS (SELECT 1 FROM records n WHERE n.collection = 'networks' AND n.id = records.data->>'networkId'
                      AND (n.deleted OR n.data->>'shareProductNames' = 'false'))
)
SELECT mode() WITHIN GROUP (ORDER BY name) AS name, count(DISTINCT net)::int AS networks
  FROM named
 GROUP BY lower(name)
HAVING count(DISTINCT net) >= $3
 ORDER BY networks DESC, lower(name)
 LIMIT $4`

/** Заводський штрихкод: 8, 12, 13 чи 14 цифр із правильною контрольною цифрою; «2…» (внутрішні) — ні. */
export function isGlobalBarcode(raw) {
  const code = String(raw ?? '').trim()
  if (!/^(\d{8}|\d{12,14})$/.test(code)) return false
  const ean = code.padStart(14, '0')
  // внутрішні коди: EAN-13 20–29 і EAN-8 з «2» (GS1: «для використання в межах магазину»)
  if ((code.length === 13 || code.length === 8) && code[0] === '2') return false
  if (/^0+$/.test(code)) return false
  let sum = 0
  for (let i = 0; i < 13; i += 1) sum += Number(ean[i]) * (i % 2 === 0 ? 3 : 1)
  return (10 - (sum % 10)) % 10 === Number(ean[13])
}

/** GET /api/barcode-names?networkId=…&code=… → { names: [{ name, networks }] } — для учасника цієї мережі. */
export async function barcodeNames(who, url) {
  const networkId = url.searchParams.get('networkId')
  const code = String(url.searchParams.get('code') ?? '').trim()
  const network = await loadNetwork(networkId)
  const userId = who.user.id
  if (network.ownerId !== userId && !(network.memberIds ?? []).includes(userId)) throw new ApiError(403, 'Немає доступу до цієї мережі', { code: 'FORBIDDEN' })
  if (!isGlobalBarcode(code)) return { names: [] }
  const { rows } = await pool.query(
    NAMES_SQL,
    [code, network.id, BARCODE_MIN_NETWORKS, LIMIT],
  )
  return { names: rows.map((r) => ({ name: r.name, networks: r.networks })) }
}
