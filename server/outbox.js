/**
 * Черга листів (коди, посилання й запрошення — з noreply@ebox.org.ua через Resend, server/mail.js; власник 2026-12-09).
 *
 * Хто надсилає лист, лише кладе його в таблицю mail_outbox і відповідає людині одразу — не чекає Resend. Черга:
 *   - не більше 60 листів за хвилину (ліміт Resend — 2 запити за секунду);
 *   - MAIL_THROTTLED (429) — пауза всієї черги на Retry-After, потім той самий лист ще раз;
 *   - MAIL_SEND чи немає зв’язку — повтор із наростаючою паузою (30 с, 1, 2, 4 хв), після 5 спроб — «не надіслано»;
 *   - MAIL_AUTH / MAIL_OFF (ключі) — без повторів, одразу «не надіслано» й рядок у журналі сервера;
 *   - лист із кодом, що вже не діє (drop_at), не надсилається.
 * Після відправки (чи відмови) текст листа стирається: у базі лишаються адреса, вид, тема й час — для лімітів і стану запрошення.
 *
 * Розробка й самоперевірки (scripts/*selftest*): без ключа Resend і з MAIL_DEV_ECHO=1 (не на Railway) лист не
 * надсилається, а друкується в консоль сервера, і відповіді віддають код / токен (devCode, devToken) — див. devEcho().
 */
import { pool } from './db.js'
import { overLimit } from './login-guard.js'
import { mailConfigured, sendMail } from './mail.js'

// MAIL_PER_MINUTE — лише для перевірок (scripts/email-selftest-local.mjs шле десятки листів за хвилину)
const PER_MINUTE = Number(process.env.MAIL_PER_MINUTE) || 60
const MAX_ATTEMPTS = 5
const HOUR = 60 * 60 * 1000

/** Лише розробка: ключів немає, MAIL_DEV_ECHO=1 і це не Railway — коди й токени повертаються у відповіді. */
export const devEcho = () => process.env.MAIL_DEV_ECHO === '1' && !mailConfigured() && !process.env.RAILWAY_ENVIRONMENT

/** 'on' — листи йдуть; 'dev' — друкуються в консоль (розробка); 'off' — ключів немає, листи не підуть. */
export const mailMode = () => (mailConfigured() ? 'on' : devEcho() ? 'dev' : 'off')

/**
 * Скільки ще листів можна на цю адресу і з цієї IP-адреси (власник 2026-12-08, план): на адресу — 5 за годину й 20 за добу,
 * з адреси клієнта — 30 за годину. → null або 'address' / 'ip'. Запрошення працівників мають свої ліміти (server/members.js),
 * нагадування про зміни (kind 'shift') — не більше кількох на день і кодам входу не заважають.
 */
export async function mailBudget(to, ip) {
  const { rows } = await pool.query(
    `SELECT count(*) FILTER (WHERE created_at > now() - interval '1 hour') AS hour, count(*) AS day
       FROM mail_outbox WHERE to_email = $1 AND kind NOT IN ('invite', 'shift') AND created_at > now() - interval '1 day'`,
    [to]
  )
  if (Number(rows[0].hour) >= 5 || Number(rows[0].day) >= 20) return 'address'
  if (ip && overLimit(`mail-ip:${ip}`, 30, HOUR)) return 'ip'
  return null
}

/**
 * Покласти лист у чергу → id. dropAfterMs — після скількох мс лист уже не потрібен (код перестав діяти).
 * ref — до чого лист (наприклад 'invite:<id>' — стан листа в «Працівниках»).
 */
export async function enqueueMail({ to, kind, ref = null, subject, html, text, dropAfterMs = null }) {
  const { rows } = await pool.query(
    `INSERT INTO mail_outbox (to_email, kind, ref, subject, html, text, drop_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
    [to, kind, ref, String(subject).slice(0, 250), html ?? null, text ?? null, dropAfterMs ? new Date(Date.now() + dropAfterMs) : null]
  )
  kick()
  return rows[0].id
}

let sentTimes = [] // коли надіслано останні листи (для 60 за хвилину)
let pausedUntil = 0 // Resend попросив зачекати (429)
let running = false
let again = false // поки черга працювала, прийшов новий лист
let timer = null

function schedule(ms) {
  if (timer) clearTimeout(timer)
  timer = setTimeout(() => {
    timer = null
    tick()
  }, Math.max(0, ms))
  timer.unref?.()
}

/** Є новий лист — розібрати чергу зараз. */
export function kick() {
  if (running) again = true
  else if (!timer) schedule(0)
}

const finish = (id, error) =>
  pool.query(
    error
      ? 'UPDATE mail_outbox SET failed_at = now(), error = $2, html = NULL, text = NULL WHERE id = $1'
      : 'UPDATE mail_outbox SET sent_at = now(), error = NULL, html = NULL, text = NULL WHERE id = $1',
    error ? [id, error] : [id]
  )

async function deliver(row) {
  if (row.drop_at && new Date(row.drop_at) <= new Date()) return finish(row.id, 'EXPIRED')
  if (devEcho()) {
    // розробка: лист — у консоль сервера (там код чи посилання), а не в Resend
    console.log(`DEV_MAIL #${row.id} → ${row.to_email} | ${row.subject}\n${row.text ?? ''}\n`)
    return finish(row.id, null)
  }
  try {
    await sendMail({ to: row.to_email, subject: row.subject, html: row.html, text: row.text })
    sentTimes.push(Date.now())
    await finish(row.id, null)
  } catch (err) {
    const code = err?.code ?? 'MAIL_SEND'
    if (code === 'MAIL_THROTTLED') {
      const wait = Math.max(1, Number(err.retryAfter) || 60)
      pausedUntil = Date.now() + wait * 1000
      await pool.query(`UPDATE mail_outbox SET next_at = now() + make_interval(secs => $2), error = $3 WHERE id = $1`, [row.id, wait, code])
      return
    }
    if (code === 'MAIL_AUTH' || code === 'MAIL_OFF') {
      console.error(`Пошта: лист #${row.id} (${row.kind}) не надіслано — ${code}: ${err.message}`)
      return finish(row.id, code)
    }
    const attempts = row.attempts + 1
    if (attempts >= MAX_ATTEMPTS) {
      console.error(`Пошта: лист #${row.id} (${row.kind}) не надіслано після ${attempts} спроб — ${err?.message ?? code}`)
      await pool.query('UPDATE mail_outbox SET attempts = $2 WHERE id = $1', [row.id, attempts])
      return finish(row.id, 'MAIL_SEND')
    }
    const wait = 30 * 2 ** (attempts - 1)
    await pool.query(`UPDATE mail_outbox SET attempts = $2, next_at = now() + make_interval(secs => $3), error = 'MAIL_SEND' WHERE id = $1`, [row.id, attempts, wait])
  }
}

async function tick() {
  if (running || !pool) return
  running = true
  again = false
  try {
    for (;;) {
      const now = Date.now()
      if (pausedUntil > now) return schedule(pausedUntil - now)
      sentTimes = sentTimes.filter((at) => now - at < 60_000)
      const room = PER_MINUTE - sentTimes.length
      if (room <= 0) return schedule(60_000 - (now - sentTimes[0]) + 50)
      const { rows } = await pool.query(
        'SELECT * FROM mail_outbox WHERE sent_at IS NULL AND failed_at IS NULL AND next_at <= now() ORDER BY id LIMIT $1',
        [room]
      )
      if (!rows.length) return
      for (const row of rows) {
        await deliver(row)
        if (pausedUntil > Date.now()) break
      }
    }
  } catch (err) {
    console.error('Пошта: черга', err)
  } finally {
    running = false
    if (again && !timer) schedule(0)
  }
}

/** Після підготовки бази: розібрати те, що лишилось із минулого запуску, далі — раз на 15 с (повтори за next_at). */
export function startOutbox() {
  kick()
  setInterval(() => kick(), 15_000).unref?.()
}
