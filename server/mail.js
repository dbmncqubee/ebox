/**
 * Листи від імені EBox — Microsoft 365 через Microsoft Graph, без сторонніх сервісів (власник 2026-12-08: noreply@ebox.org.ua
 * для кодів і посилань, support@ebox.org.ua — для звернень).
 *
 * Ключі — лише змінні середовища Railway (у репозиторії й у чаті їх немає):
 *   MS_TENANT_ID, MS_CLIENT_ID, MS_CLIENT_SECRET — програма в Microsoft Entra з дозволом Mail.Send (обмеженим скринькою noreply);
 *   MAIL_FROM — від кого (noreply@ebox.org.ua); SUPPORT_EMAIL — куди звернення (типово support@ebox.org.ua).
 * Немає ключів — mailConfigured() === false, а sendMail кидає помилку з code 'MAIL_OFF': хто викликає, вирішує сам
 * (звернення до підтримки, наприклад, лишаються в базі). Інші коди: 'MAIL_AUTH' (токен), 'MAIL_SEND' (лист не прийнято),
 * 'MAIL_THROTTLED' (429 від Microsoft; error.retryAfter — через скільки секунд повторити).
 *
 * Перевірки (scripts/*selftest*) підставляють свій «Microsoft» через MAIL_LOGIN_BASE / MAIL_GRAPH_BASE.
 */
const LOGIN_BASE = () => process.env.MAIL_LOGIN_BASE || 'https://login.microsoftonline.com'
const GRAPH_BASE = () => process.env.MAIL_GRAPH_BASE || 'https://graph.microsoft.com'
const TIMEOUT_MS = 15_000

const env = () => ({
  tenant: process.env.MS_TENANT_ID,
  client: process.env.MS_CLIENT_ID,
  secret: process.env.MS_CLIENT_SECRET,
  from: process.env.MAIL_FROM,
})

/** Куди йдуть звернення й звіти «Надіслати розробнику». */
export const supportAddress = () => process.env.SUPPORT_EMAIL || 'support@ebox.org.ua'

export function mailConfigured() {
  const e = env()
  return Boolean(e.tenant && e.client && e.secret && e.from)
}

class MailError extends Error {
  constructor(message, code, retryAfter = null) {
    super(message)
    this.code = code
    // 'MAIL_THROTTLED' (Microsoft відповів 429 — ліміт ~30 листів за хвилину): через скільки секунд можна знову
    this.retryAfter = retryAfter
  }
}

// токен програми (client credentials) — живе ~1 год; беремо новий за хвилину до кінця
let cached = null // { value, until }

async function accessToken(force = false) {
  if (!force && cached && cached.until > Date.now()) return cached.value
  const { tenant, client, secret } = env()
  const res = await fetch(`${LOGIN_BASE()}/${encodeURIComponent(tenant)}/oauth2/v2.0/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: client, client_secret: secret, scope: 'https://graph.microsoft.com/.default', grant_type: 'client_credentials' }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok || !data.access_token) {
    // без тексту відповіді в журналі: там може бути ідентифікатор програми — досить коду
    throw new MailError(`Microsoft не видав токен (${res.status} ${data.error ?? ''})`.trim(), 'MAIL_AUTH')
  }
  cached = { value: data.access_token, until: Date.now() + Math.max(60, Number(data.expires_in) - 60) * 1000 }
  return cached.value
}

const recipients = (list) => [list].flat().filter(Boolean).map((address) => ({ emailAddress: { address } }))

/**
 * Надіслати лист від MAIL_FROM. text — звичайний текст (переноси рядків зберігаються); html — якщо треба оформлений.
 * replyTo — куди піде «Відповісти» (звернення: на пошту людини). Відповідь Graph — 202 без тіла.
 */
export async function sendMail({ to, subject, text, html, replyTo }) {
  if (!mailConfigured()) throw new MailError('Пошту не налаштовано (немає ключів Microsoft 365)', 'MAIL_OFF')
  const message = {
    subject: String(subject ?? '').slice(0, 250),
    body: html ? { contentType: 'HTML', content: html } : { contentType: 'Text', content: String(text ?? '') },
    toRecipients: recipients(to),
    ...(replyTo ? { replyTo: recipients(replyTo) } : {}),
  }
  const post = async (token) =>
    fetch(`${GRAPH_BASE()}/v1.0/users/${encodeURIComponent(env().from)}/sendMail`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ message, saveToSentItems: false }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
  let res = await post(await accessToken())
  // токен відкликали чи змінили ключ — один раз із новим
  if (res.status === 401) res = await post(await accessToken(true))
  if (res.status === 429) {
    // Retry-After — секунди (або дата); немає — 60 с
    const header = res.headers.get('retry-after')
    const seconds = Number(header)
    const fromDate = header && !Number.isFinite(seconds) ? Math.ceil((Date.parse(header) - Date.now()) / 1000) : NaN
    const retryAfter = Math.max(1, Number.isFinite(seconds) ? Math.ceil(seconds) : Number.isFinite(fromDate) ? fromDate : 60)
    throw new MailError(`Microsoft просить зачекати ${retryAfter} с (забагато листів)`, 'MAIL_THROTTLED', retryAfter)
  }
  if (res.status !== 202 && !res.ok) {
    const data = await res.json().catch(() => ({}))
    throw new MailError(`Microsoft не прийняв лист (${res.status} ${data.error?.code ?? ''})`.trim(), 'MAIL_SEND')
  }
  return { ok: true }
}
