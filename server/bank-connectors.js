/**
 * Підключення до API банків (виписка для декларації, server/bank.js). Кожен банк:
 *   { id, name, help, accounts(token) → [{ id, iban, currency, name }],
 *     transactions(token, account, from 'YYYY-MM-DD', to 'YYYY-MM-DD') → [операція в спільному виді] }
 * Спільний вид операції: { account, bankId, at ISO, amount (+ надходження, − списання), currency, counterName,
 * counterIban, counterCode, purpose }.
 *
 * Джерела (прочитано 2026-11-19, нотатки — side-session-notes/…/bank-apis.md):
 *   ПриватБанк «Автоклієнт» API v3 — https://api.privatbank.ua/ : токен ФОП створює сам у Приват24 для бізнесу,
 *     обмеження «лише баланси й транзакції» можливе; заголовки User-Agent, token, Content-Type з charset;
 *     не частіше 1 запиту на секунду; дати ДД-ММ-РРРР; сторінки followId ← next_page_id, limit ≤ 500;
 *     унікальність — REF+REFN; PR_PR: r — проведена, p — проводиться, t — сторнована, n — забракована.
 *   Монобанк — особистий токен НЕ для сервісу, що забирає дані клієнтів на свої сервери (лише корпоративний API за
 *     заявкою банку) → поки лише файл виписки. Ощадбанк — API лише для авторизованих НБУ надавачів → файл виписки.
 */
const PRIVAT = process.env.PRIVAT_API_BASE || 'https://acp.privatbank.ua'
const UA = 'EBox'
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const ddmmyyyy = (iso) => `${iso.slice(8, 10)}-${iso.slice(5, 7)}-${iso.slice(0, 4)}`

/** «07.01.2020 02:58:00» за київським часом → ISO. */
function kyivToIso(text) {
  const m = String(text ?? '').match(/^(\d{2})\.(\d{2})\.(\d{4})(?:\s+(\d{2}):(\d{2})(?::(\d{2}))?)?/)
  if (!m) return null
  const [, d, mo, y, h = '12', mi = '00', s = '00'] = m
  const probe = new Date(Date.UTC(Number(y), Number(mo) - 1, Number(d), 12))
  const name = new Intl.DateTimeFormat('en-US', { timeZone: 'Europe/Kyiv', timeZoneName: 'shortOffset' }).formatToParts(probe).find((p) => p.type === 'timeZoneName')?.value ?? 'GMT+2'
  const off = Number(name.replace('GMT', '')) || 2
  return new Date(Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(h) - off, Number(mi), Number(s))).toISOString()
}

let lastPrivatCall = 0
async function privatGet(token, path, params) {
  // банк радить не частіше 1 запиту на секунду
  const wait = lastPrivatCall + 1100 - Date.now()
  if (wait > 0) await sleep(wait)
  lastPrivatCall = Date.now()
  const qs = new URLSearchParams(Object.entries(params).filter(([, v]) => v != null && v !== ''))
  let res
  try {
    res = await fetch(`${PRIVAT}${path}?${qs}`, {
      headers: { 'User-Agent': UA, token, 'Content-Type': 'application/json;charset=utf8' },
      signal: AbortSignal.timeout(30_000),
    })
  } catch {
    throw new Error('ПриватБанк не відповідає. Спробуємо пізніше.')
  }
  const text = await res.text()
  let data = null
  try {
    data = JSON.parse(text)
  } catch {
    // не JSON
  }
  if (res.status === 401) throw new Error('ПриватБанк не прийняв токен — скопіюйте його з «Інтеграція (Автоклієнт)» ще раз')
  if (res.status === 403) throw new Error('Підключення «Автоклієнт» вимкнене в Приват24 для бізнесу')
  if (!res.ok || data?.status === 'ERROR') throw new Error(`ПриватБанк: ${data?.message || `помилка ${res.status}`}`)
  return data
}

/** Усі сторінки відповіді (followId ← next_page_id, поки exist_next_page). */
async function privatAll(token, path, params, listKey) {
  const out = []
  let followId = null
  for (let page = 0; page < 1000; page++) {
    const data = await privatGet(token, path, { ...params, limit: 100, followId })
    out.push(...(data?.[listKey] ?? []))
    if (!data?.exist_next_page || !data?.next_page_id) break
    followId = data.next_page_id
  }
  return out
}

const privat = {
  id: 'privat',
  name: 'ПриватБанк',
  // кроки — рядками (вкладка «Банк» показує нумерованим списком)
  help: [
    'Відкрийте Приват24 для бізнесу й виберіть свій ФОП.',
    'Знайдіть пошуком «Інтеграція (Автоклієнт)» → синя кнопка «Підключити API» (не «Автоклієнт» і не «Модуль обміну») → назва «EBox», IP-адреси не вказуйте → «Підключити».',
    'Відкрийте налаштування нового підключення (шестірня) → «Обмеження по сервісам» → залиште лише «Отримання балансів і транзакцій за рахунками».',
    'Натисніть «Приймаю», скопіюйте токен і вставте його нижче.',
  ].join('\n'),
  /** Рахунки — з балансів (без acc банк віддає всі активні рахунки). */
  async accounts(token) {
    const today = new Date().toISOString().slice(0, 10)
    const balances = await privatAll(token, '/api/statements/balance', { startDate: ddmmyyyy(today), endDate: ddmmyyyy(today) }, 'balances')
    const seen = new Set()
    return balances
      .filter((b) => b?.acc && !seen.has(b.acc) && seen.add(b.acc))
      .map((b) => ({ id: b.acc, iban: String(b.acc).toUpperCase(), currency: b.currency || 'UAH', name: b.nameACC || null }))
  },
  /** Операції рахунку за [from, to] — помісячно (найбільший діапазон банк не називає), лише проведені (PR_PR r). */
  async transactions(token, account, from, to) {
    const out = []
    let start = from
    while (start <= to) {
      const d = new Date(`${start}T00:00:00Z`)
      const monthEnd = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).toISOString().slice(0, 10)
      const end = monthEnd < to ? monthEnd : to
      const list = await privatAll(token, '/api/statements/transactions', { acc: account.iban, startDate: ddmmyyyy(start), endDate: ddmmyyyy(end) }, 'transactions')
      for (const t of list) {
        if (t.PR_PR && t.PR_PR !== 'r') continue
        const sum = Number(String(t.SUM ?? '0').replace(',', '.'))
        if (!Number.isFinite(sum)) continue
        out.push({
          account: account.iban,
          bankId: t.REF ? `${t.REF}/${t.REFN ?? ''}` : t.ID ? `id:${t.ID}` : null,
          at: kyivToIso(t.DATE_TIME_DAT_OD_TIM_P || t.DAT_OD || t.DAT_KL),
          amount: t.TRANTYPE === 'D' ? -sum : sum,
          currency: t.CCY || 'UAH',
          counterName: t.AUT_CNTR_NAM ?? '',
          counterIban: t.AUT_CNTR_ACC ?? '',
          counterCode: t.AUT_CNTR_CRF ?? '',
          purpose: t.OSND ?? '',
        })
      }
      start = new Date(Date.parse(`${end}T00:00:00Z`) + 86400000).toISOString().slice(0, 10)
    }
    return out.filter((t) => t.at)
  },
}

export const CONNECTORS = { privat }
