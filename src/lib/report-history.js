/**
 * Історія звітів мережі (синхронізується: колекція `reports`, область `net:<мережа>` — SYNC.md).
 * Запис — сформований звіт: що, за який період, по яких магазинах, хто й коли сформував.
 * Сам документ (A4, Excel) щоразу будується з журналу чеків за цей період (дані вже не змінюються),
 * у записі — лише підсумок для списку; декларація — ще й XML (як сформовано) і відмітка «Подано».
 *
 * { id, networkId, kind: 'sales' | 'declaration', storeIds: [id] | null (усі магазини мережі),
 *   period: { kind, from, to, label, bucket }, fiscal, createdAt, createdById, createdBy,
 *   totals: { net, sales, returns, salesCount, returnsCount },
 *   declaration?: { year, q, rate, lines, details, xml, fileName },
 *   filedAt?, filedBy?,
 *   submission?: { at, by, status, message, id, kvt1: { fileName, base64 } | null } — подано з EBox прямо в ДПС,
 *   source?: 'cabinet' — подана декларація з кабінету ДПС (id «dps-<codRegdoc>»),
 *   dps?: { id, nreg, status, flags, type } — дані ДПС про подану декларацію (з кабінету) }
 * Подані декларації (filedAt / dps / подання з EBox) з історії не видаляються — вони вже в ДПС назавжди.
 */
import { getCurrentUser, subscribe as subscribeAuth } from '@/lib/auth'
import { formatShortName } from '@/lib/user-name'
import { newId } from '@/lib/utils'

const KEY = 'ebox.mock.reports'

function readAll() {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '[]') ?? []
  } catch {
    return []
  }
}

const listeners = new Set()
function writeAll(list) {
  try {
    localStorage.setItem(KEY, JSON.stringify(list))
  } catch {
    throw new Error('Не вдалося зберегти звіт. Перевірте налаштування браузера.')
  }
  listeners.forEach((l) => l())
}

export function subscribe(listener) {
  listeners.add(listener)
  const onStorage = (event) => (event.key === null || event.key === KEY) && listener()
  window.addEventListener('storage', onStorage)
  const offAuth = subscribeAuth(listener)
  return () => {
    listeners.delete(listener)
    window.removeEventListener('storage', onStorage)
    offAuth()
  }
}

let cachedRaw
let cached = []
/** Усі звіти на пристрої (нові зверху). Той самий масив, поки дані не змінились. */
export function getReportsSnapshot() {
  let raw = null
  try {
    raw = localStorage.getItem(KEY)
  } catch {
    raw = null
  }
  if (raw !== cachedRaw) {
    cachedRaw = raw
    cached = readAll().sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
  }
  return cached
}

/** Сформувати звіт (запис в історії). → запис */
export function addReport(data) {
  const user = getCurrentUser()
  const record = {
    ...data,
    id: newId(),
    createdAt: new Date().toISOString(),
    createdById: user?.id ?? null,
    createdBy: user ? formatShortName(user) : '',
  }
  writeAll([...readAll(), record])
  return record
}

/**
 * Записати відповідь ДПС на подання з EBox. Прийнято до обробки (OK, квитанція № 1) — декларація подана
 * цим днем (дата подання — за квитанцією № 1). Помилка — лише запис спроби.
 */
export function setSubmission(id, reply) {
  const user = getCurrentUser()
  const by = user ? formatShortName(user) : ''
  const at = new Date().toISOString()
  const submission = { at, by, status: reply.status, message: reply.message ?? '', id: reply.id ?? null, kvt1: reply.kvt1 ?? null }
  writeAll(readAll().map((r) => (r.id !== id ? r : { ...r, submission, ...(reply.status === 'OK' ? { filedAt: at, filedBy: by } : {}) })))
}

/** Чи декларація вже в ДПС (тоді з історії її не прибрати й позначку не зняти). */
const REJECTED_TEXT = /не\s*прийн|відмов|помилк|не\s*зареєстр/i
/**
 * Уже подана й не відхилена ДПС декларація того самого платника за той самий період (рік і квартал), крім except —
 * або null. Тоді ще одну «звітну» не формуємо й не подаємо: ДПС її не прийме (виправити — лише уточнюючою).
 */
export function filedFor(reports, { tin, year, q, except = null }) {
  const t = String(tin ?? '').trim()
  return (
    reports.find(
      (r) =>
        r.id !== except &&
        r.kind === 'declaration' &&
        !r.declaration?.reference &&
        r.declaration?.year === year &&
        r.declaration?.q === q &&
        (!t || !r.declaration?.details?.tin || String(r.declaration.details.tin).trim() === t) &&
        (r.dps || r.filedAt || r.submission?.status === 'OK') &&
        !REJECTED_TEXT.test(r.dps?.status ?? '')
    ) ?? null
  )
}

export const isFiledInDps = (r) => Boolean(r?.dps || r?.source === 'cabinet' || r?.submission?.status === 'OK')

const QUARTER_LABELS = ['I квартал', 'Півріччя', '9 місяців', 'Рік']
const QUARTER_END_MONTH = [3, 6, 9, 12]

/**
 * Подані декларації з кабінету ДПС → в історію (синхронізується між пристроями). Подану з EBox (та сама
 * декларація: той самий рік і квартал, подано в ті самі дні) лише доповнюємо даними ДПС; решту додаємо записом
 * «dps-<id>» (повторно — оновлюємо стан). Нічого не змінилось — нічого не пишемо.
 */
export function mergeCabinetDeclarations(networkId, filed) {
  const all = readAll()
  let changed = false
  const next = [...all]
  for (const f of filed) {
    if (!f.year || !f.q) continue
    const dps = { id: f.id, nreg: f.nreg ?? null, status: f.status ?? '', flags: f.flags ?? null, type: f.type ?? 0 }
    const near = (r) => r.filedAt && f.filedAt && Math.abs(new Date(r.filedAt) - new Date(f.filedAt)) < 3 * 86400000
    const linked = next.findIndex((r) => r.dps?.id === f.id && r.source !== 'cabinet')
    const own = linked >= 0 ? linked : next.findIndex((r) => r.kind === 'declaration' && !r.dps && r.submission?.status === 'OK' && r.declaration?.year === f.year && r.declaration?.q === f.q && near(r))
    if (own >= 0) {
      if (JSON.stringify(next[own].dps) !== JSON.stringify(dps)) {
        next[own] = { ...next[own], dps }
        changed = true
      }
      continue
    }
    const id = `dps-${f.id}`
    // XML уже відомої декларації сервер не качає вдруге (known) — беремо те, що вже є в історії
    const prev = next.find((r) => r.id === id)?.declaration
    const d = f.declaration ?? (prev?.xml ? prev : null)
    const lines = d?.lines ?? {}
    // 1–2 група (F0103407): до сплати — єдиний податок за квартали, військовий збір — рядок 22
    const annual = d?.form === 'F0103407'
    const quarterTax = ['02', '03'].flatMap((g) => [1, 2, 3, 4].map((q) => lines[`R${g}G${q}`] ?? 0)).reduce((a, v) => a + v, 0)
    const record = {
      id,
      networkId,
      kind: 'declaration',
      source: 'cabinet',
      storeIds: null,
      period: {
        kind: 'declaration',
        from: new Date(f.year, 0, 1).toISOString(),
        to: new Date(f.year, QUARTER_END_MONTH[f.q - 1], 1).toISOString(),
        label: `${QUARTER_LABELS[f.q - 1]} ${f.year}`,
        bucket: 'month',
      },
      createdAt: f.filedAt ?? new Date().toISOString(),
      createdById: null,
      createdBy: 'Кабінет ДПС',
      totals: { net: lines.R008G3 ?? 0, tax: annual ? Math.round(quarterTax * 100) / 100 : lines.R014G3 ?? 0, levy: annual ? lines.R022G3 ?? 0 : lines.R025G3 ?? 0 },
      declaration: d
        ? { annex: f.annex ?? prev?.annex ?? null, form: d.form ?? f.form ?? 'F0103309', group: d.group ?? null, reference: Boolean(d.reference), year: f.year, q: f.q, rate: d.rate, type: f.type ?? 0, lines, details: d.details, xml: d.xml, fileName: null }
        : { form: f.form ?? null, year: f.year, q: f.q, type: f.type ?? 0, lines: {}, details: { kveds: [] } },
      filedAt: f.filedAt,
      filedBy: 'Кабінет ДПС',
      dps,
    }
    const at = next.findIndex((r) => r.id === id)
    if (at < 0) {
      next.push(record)
      changed = true
    } else if (JSON.stringify({ ...next[at], networkId: record.networkId }) !== JSON.stringify(record)) {
      next[at] = { ...record, networkId: next[at].networkId }
      changed = true
    }
  }
  if (changed) writeAll(next)
  return changed
}

/** Видалити звіт з історії. */
export async function deleteReport(id) {
  if (readAll().some((r) => r.id === id && (r.filedAt || isFiledInDps(r)))) throw new Error('Подану декларацію не можна видалити — вона вже в ДПС')
  writeAll(readAll().filter((r) => r.id !== id))
}
