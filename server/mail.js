/**
 * Листи від імені EBox — через Resend (власник 2026-12-09: «будем делать все на resend»), з noreply@ebox.org.ua.
 * Коди, посилання для відновлення пароля й запрошення працівників; черга — server/outbox.js.
 *
 * Ключі — лише змінні середовища Railway (у репозиторії й у чаті їх немає):
 *   RESEND_API_KEY — ключ Resend (дозвіл «Sending access», домен ebox.org.ua);
 *   MAIL_FROM — від кого (noreply@ebox.org.ua; ім’я відправника — «EBox»).
 * Немає ключа — mailConfigured() === false, а sendMail кидає помилку з code 'MAIL_OFF'. Інші коди: 'MAIL_AUTH' (ключ
 * неправильний чи відкликаний, домен не підтверджено), 'MAIL_SEND' (лист не прийнято), 'MAIL_THROTTLED' (429 — забагато
 * листів; error.retryAfter — через скільки секунд повторити).
 *
 * Перевірки (scripts/*selftest*) підставляють свій «Resend» через MAIL_API_BASE.
 */
const API_BASE = () => process.env.MAIL_API_BASE || 'https://api.resend.com'
const TIMEOUT_MS = 15_000

const env = () => ({ key: process.env.RESEND_API_KEY, from: process.env.MAIL_FROM })

export function mailConfigured() {
  const e = env()
  return Boolean(e.key && e.from)
}

class MailError extends Error {
  constructor(message, code, retryAfter = null) {
    super(message)
    this.code = code
    this.retryAfter = retryAfter
  }
}

// «EBox <noreply@ebox.org.ua>», якщо в MAIL_FROM лише адреса
const sender = (from) => (from.includes('<') ? from : `EBox <${from}>`)

/**
 * Надіслати лист від MAIL_FROM. text — звичайний текст; html — оформлений (тоді text — запасний для простих поштових
 * програм). replyTo — куди піде «Відповісти» (необов’язково).
 */
export async function sendMail({ to, subject, text, html, replyTo }) {
  if (!mailConfigured()) throw new MailError('Пошту не налаштовано (немає ключа Resend)', 'MAIL_OFF')
  const { key, from } = env()
  const payload = {
    from: sender(from),
    to: [to].flat().filter(Boolean),
    subject: String(subject ?? '').slice(0, 250),
    ...(html ? { html } : {}),
    ...(text != null ? { text: String(text) } : {}),
    ...(replyTo ? { reply_to: replyTo } : {}),
  }
  let res
  try {
    res = await fetch(`${API_BASE()}/emails`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
  } catch (err) {
    throw new MailError(`Resend не відповів (${err?.name ?? 'помилка мережі'})`, 'MAIL_SEND')
  }
  if (res.ok) return { ok: true }
  const data = await res.json().catch(() => ({}))
  // без тексту відповіді в журналі: лише код і назва помилки Resend
  const what = `${res.status} ${data.name ?? ''}`.trim()
  if (res.status === 429) {
    // Retry-After — секунди (або дата); немає — 60 с
    const header = res.headers.get('retry-after')
    const seconds = Number(header)
    const fromDate = header && !Number.isFinite(seconds) ? Math.ceil((Date.parse(header) - Date.now()) / 1000) : NaN
    const retryAfter = Math.max(1, Number.isFinite(seconds) ? Math.ceil(seconds) : Number.isFinite(fromDate) ? fromDate : 60)
    throw new MailError(`Resend просить зачекати ${retryAfter} с (${what})`, 'MAIL_THROTTLED', retryAfter)
  }
  // 401 — ключ неправильний; 403 — ключ без дозволу чи домен ще не підтверджено: повтори не допоможуть
  if (res.status === 401 || res.status === 403) throw new MailError(`Resend не прийняв ключ чи домен (${what})`, 'MAIL_AUTH')
  throw new MailError(`Resend не прийняв лист (${what})`, 'MAIL_SEND')
}
