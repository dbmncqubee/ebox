/**
 * Звіти про помилки з браузера й програми для Windows (рішення власника 2026-11-19): щоб про збій у касира
 * дізнаватися не з дзвінка. Без сторонніх сервісів — лише наш сервер і база.
 *
 *   POST /api/client-errors      — помилка з пристрою (вхід необов’язковий: помилка могла статися й до входу);
 *   POST /api/client-errors/csp  — порушення політики вмісту (CSP, режим «лише звіт», server.js);
 *   GET  /api/client-errors      — останні помилки пристроїв цього акаунта за 14 днів (вкладка «Безпека»).
 * Кожна помилка — ще й рядок «CLIENT_ERROR …» у журналі сервера (Railway → Logs).
 * Захист від зливи: з однієї адреси — не більше 30 звітів за 10 хв; поля обрізаються; старші за 30 днів стираються.
 *
 * Звіт з вікна помилки програми для Windows (electron/crash.html, «Надіслати розробнику»; власник 2026-12-08) — kind 'desktop':
 * версія / оболонка / інтерфейс — у version, опис і хвіст журналу — у stack, вид збою — у url (desktop:crash | start | update |
 * last), Windows і коментар людини — у device. Їх надсилають лише за кнопкою, тож свій ліміт: 10 за годину з адреси.
 */
import { ApiError } from './auth.js'
import { pool } from './db.js'
import { clientIp } from './login-guard.js'
import { notifyCrash } from './support.js'

const LIMIT = 30
const WINDOW_MS = 10 * 60 * 1000
const counters = new Map() // адреса → [час]
const DESKTOP_LIMIT = 10
const DESKTOP_WINDOW_MS = 60 * 60 * 1000

const cut = (value, max) => (value == null ? null : String(value).slice(0, max))

function allow(ip, { limit = LIMIT, windowMs = WINDOW_MS, key = ip } = {}) {
  const now = Date.now()
  const list = (counters.get(key) ?? []).filter((at) => now - at < windowMs)
  if (list.length >= limit) {
    counters.set(key, list)
    return false
  }
  list.push(now)
  counters.set(key, list)
  return true
}

setInterval(() => {
  const now = Date.now()
  for (const [key, list] of counters) if (!list.some((at) => now - at < DESKTOP_WINDOW_MS)) counters.delete(key)
}, WINDOW_MS).unref()

let lastCleanup = 0
async function store(entry) {
  // без переносів рядка: інакше зі звіту без входу можна «дописати» в журнал сервера підроблені рядки (аудит 2026-12-08)
  const line = (v) => String(v ?? '').replace(/[\r\n]+/g, ' ')
  console.error(`CLIENT_ERROR ${line(entry.kind)} | ${line(entry.message)} | ${line(entry.url)} | ${line(entry.version)} | user ${line(entry.userId ?? '—')}`)
  if (!pool) return
  await pool.query(
    'INSERT INTO client_errors (user_id, kind, message, stack, url, version, device) VALUES ($1, $2, $3, $4, $5, $6, $7)',
    [entry.userId, entry.kind, entry.message, entry.stack, entry.url, entry.version, JSON.stringify(entry.device ?? {})]
  )
  if (Date.now() - lastCleanup > 6 * 60 * 60 * 1000) {
    lastCleanup = Date.now()
    await pool.query("DELETE FROM client_errors WHERE at < now() - interval '30 days'").catch(() => {})
  }
}

/** POST /api/client-errors: { kind, message, stack, url, version, device }; who — якщо вхід є. */
export async function reportClientError(req, body, who) {
  const ip = clientIp(req)
  const desktop = body?.kind === 'desktop'
  if (!(desktop ? allow(ip, { limit: DESKTOP_LIMIT, windowMs: DESKTOP_WINDOW_MS, key: `desktop:${ip}` }) : allow(ip))) return { ok: true, skipped: true }
  const message = cut(body?.message, 500)
  if (!message) throw new ApiError(400, 'Немає тексту помилки')
  const ua = cut(req.headers['user-agent'], 300)
  const entry = {
    userId: who?.user?.id ?? null,
    kind: cut(body.kind, 30) ?? 'error',
    message,
    stack: cut(body.stack, 4000),
    url: cut(body.url, 300),
    version: cut(body.version, 100),
    device: desktop
      ? { ua, os: cut(body.device?.os, 200), at: cut(body.device?.at, 40), comment: cut(body.device?.comment, 500) }
      : { ua, screen: cut(body.device?.screen, 30), storage: cut(body.device?.storage, 20) },
  }
  await store(entry)
  // «Надіслати розробнику» — ще й листом на support@ (server/support.js); не чекаємо: вікно помилки не має висіти на пошті
  if (desktop) void notifyCrash(entry, who)
  return { ok: true }
}

/** POST /api/client-errors/csp — звіт браузера про порушення CSP ({ "csp-report": {...} }). */
export async function reportCsp(req, body) {
  if (!allow(clientIp(req))) return { ok: true, skipped: true }
  const report = body?.['csp-report'] ?? body ?? {}
  const directive = report['violated-directive'] ?? report.effectiveDirective ?? '?'
  const blocked = report['blocked-uri'] ?? report.blockedURL ?? '?'
  await store({
    userId: null,
    kind: 'csp',
    message: cut(`${directive} → ${blocked}`, 500),
    stack: cut(report['source-file'] ? `${report['source-file']}:${report['line-number'] ?? ''}` : null, 400),
    url: cut(report['document-uri'] ?? report.documentURL, 300),
    version: null,
    device: { ua: cut(req.headers['user-agent'], 300) },
  })
  return { ok: true }
}

/** GET /api/client-errors — помилки пристроїв цього акаунта за 14 днів (нові зверху, до 50). */
export async function listClientErrors({ user }) {
  const { rows } = await pool.query(
    "SELECT id, at, kind, message, url, version FROM client_errors WHERE user_id = $1 AND at > now() - interval '14 days' ORDER BY at DESC LIMIT 50",
    [user.id]
  )
  return { errors: rows }
}
