/**
 * Виписки банків (сервер — server/bank.js; повернуто 2026-11-30): підключення банку токеном (API), файл виписки будь-якого
 * банку, дохід на рахунок за період з розбором «дохід чи ні» і «дірками» в покритті. Кожен — свій рахунок, своїм входом;
 * у повний дохід ФОП (чеки + рахунок) його додає сервер («ФОП мережі»).
 */
import { apiFetch } from '@/lib/api'
import { getAccountToken, getAuthSnapshot } from '@/lib/auth'

/** Види надходжень (власник може змінити для відправника). */
export const BANK_KINDS = {
  income: 'Дохід',
  acquiring: 'Еквайринг — уже в чеках ПРРО',
  cash: 'Готівка з каси — уже в чеках ПРРО',
  own: 'Свої кошти',
  refund: 'Повернення',
  loan: 'Позика / кредит',
  other: 'Не дохід',
}
/** Види списань (лише показ). */
export const BANK_OUT_KINDS = { budget: 'Податки й ЄСВ', expense: 'Витрата' }

function token() {
  const user = getAuthSnapshot()?.currentUser
  const t = user ? getAccountToken(user.id) : null
  if (!t) throw new Error('Увійдіть в акаунт EBox')
  return t
}

const call = (path, body) => apiFetch(path, { token: token(), ...(body !== undefined ? { body } : {}) })

/** { links: [{ id, bank, name, accounts: [{ iban, from, to }], syncedAt, error, api }], banks, storage } */
export const fetchBankLinks = () => call('/api/bank')
export const connectBank = (bank, tokenText) => call('/api/bank/connect', { bank, token: tokenText })
export const deleteBankLink = (id) => call('/api/bank/delete', { id })
export const syncBank = (id) => call('/api/bank/sync', id ? { id } : {})
/** Правило відправника: match — 'code:…' / 'iban:…', kind — з BANK_KINDS або null (прибрати). */
export const setBankRule = (match, kind) => call('/api/bank/rule', { match, kind })

/** Файл виписки (1С txt, Excel, CSV) → { added, total, accounts, period }. account — IBAN, якщо у файлі його немає. */
export async function importBankFile(file, account) {
  const bytes = new Uint8Array(await file.arrayBuffer())
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return call('/api/bank/import', { fileName: file.name, base64: btoa(binary), ...(account ? { account } : {}) })
}

const day = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

/** Дохід на рахунок за [from, to): { connected, totals, income, items, gaps }. tin — свій РНОКПП (свої перекази). */
export const fetchBankIncome = (from, to, tin) => call('/api/bank/income', { from: day(from), to: day(to), tin })
/** Виписка за [from, to) — усі операції (надходження й списання) з видом: { connected, totals, income, items, gaps }. */
export const fetchBankStatement = (from, to, tin) => call('/api/bank/income', { from: day(from), to: day(to), tin, all: true })

/** «UA21 3223 1300 0002 6007 2335 6600 1» → «UA21 … 6600 1» (коротко для рядка). */
export const shortIban = (iban) => {
  const s = String(iban ?? '').replace(/\s/g, '')
  return s.length > 12 ? `${s.slice(0, 4)} … ${s.slice(-6)}` : s
}
