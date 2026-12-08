/**
 * «Підтримка» — звернення з сайту й програми (власник 2026-12-08: «с сайта и программы можно написать сразу … нужна только
 * почта если авторизован то почта не нужна»).
 *
 *   POST /api/support { message, email?, networkId?, source?, page?, website? }
 *     увійшли — пошта й ім’я з акаунта (поле email ігнорується), мережа — лише та, де людина є;
 *     без входу — потрібна пошта, на неї прийде відповідь.
 * Звернення спершу в базу (support_messages, нічого не губиться), потім лист від noreply@ на support@ з «Відповісти» на
 * пошту людини (server/mail.js). Ключів Microsoft ще немає чи лист не пішов — звернення лежить у базі з sent_at = NULL,
 * у журналі сервера рядок SUPPORT_MESSAGE.
 * Захист: поле-пастка website (люди його не бачать), з адреси — 5 за годину, з акаунта — 10 за годину.
 *
 * Звіти «Надіслати розробнику» з вікна помилки програми для Windows теж ідуть листом на support@ — notifyCrash().
 */
import { ApiError } from './auth.js'
import { loadNetwork, pool } from './db.js'
import { clientIp, overLimit } from './login-guard.js'
import { mailConfigured, sendMail, supportAddress } from './mail.js'

const HOUR = 60 * 60 * 1000
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/
const cut = (value, max) => (value == null ? '' : String(value).trim().slice(0, max))
const oneLine = (value) => String(value ?? '').replace(/[\r\n]+/g, ' ')

const fullName = (user) => {
  const p = user?.profile ?? {}
  return [p.lastName, p.firstName, p.middleName].filter(Boolean).join(' ')
}

/** Назва мережі — лише якщо людина в ній (власник чи учасник), інакше з запиту нічого не беремо. */
async function networkName(user, networkId) {
  if (!user || !networkId) return ''
  const network = await loadNetwork(cut(networkId, 100)).catch(() => null)
  if (!network || !(network.ownerId === user.id || (network.memberIds ?? []).includes(user.id))) return ''
  return cut(network.name, 200)
}

const SOURCES = { site: 'Сайт', desktop: 'Програма для Windows' }

export async function sendSupport(req, body, who) {
  // пастка для роботів: поле приховане від людей — заповнене, отже, не людина; відповідаємо «гаразд», щоб не підказувати
  if (cut(body?.website, 200)) return { ok: true }
  const ip = clientIp(req)
  if (overLimit(`support:${ip}`, 5, HOUR) || (who && overLimit(`support-user:${who.user.id}`, 10, HOUR))) {
    throw new ApiError(429, `Забагато звернень за годину. Напишіть на ${supportAddress()} зі своєї пошти.`, { code: 'TOO_MANY_REQUESTS' })
  }
  const message = cut(body?.message, 4000)
  if (message.length < 2) throw new ApiError(400, 'Опишіть питання', { code: 'VALIDATION', field: 'message' })
  const email = who ? who.user.email : cut(body?.email, 200).toLowerCase()
  if (!EMAIL.test(email)) throw new ApiError(400, 'Вкажіть пошту, на яку відповісти', { code: 'VALIDATION', field: 'email' })

  const entry = {
    userId: who?.user.id ?? null,
    email,
    name: who ? cut(fullName(who.user), 200) : '',
    network: await networkName(who?.user, body?.networkId),
    source: SOURCES[body?.source] ?? SOURCES.site,
    page: cut(body?.page, 200),
    version: cut(body?.version, 60),
  }
  const id = pool
    ? (
        await pool.query(
          'INSERT INTO support_messages (user_id, email, name, network, source, page, version, message, ip) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id',
          [entry.userId, entry.email, entry.name, entry.network, entry.source, entry.page, entry.version, message, ip]
        )
      ).rows[0].id
    : null
  console.log(`SUPPORT_MESSAGE #${id ?? '—'} | ${oneLine(entry.email)} | ${oneLine(entry.source)} | ${oneLine(message.slice(0, 120))}`)

  if (mailConfigured()) {
    const who2 = [entry.name, entry.email].filter(Boolean).join(', ')
    const text = [
      message,
      '',
      '—',
      `Від: ${who2}${entry.userId ? ' (акаунт EBox)' : ' (без входу)'}`,
      entry.network ? `Мережа: ${entry.network}` : null,
      `Звідки: ${entry.source}${entry.version ? ` ${entry.version}` : ''}${entry.page ? ` · ${entry.page}` : ''}`,
      id ? `Звернення №${id}` : null,
    ]
      .filter((line) => line !== null)
      .join('\n')
    try {
      await sendMail({
        to: supportAddress(),
        replyTo: entry.email,
        subject: `Підтримка${id ? ` №${id}` : ''}: ${oneLine(message).slice(0, 60)}`,
        text,
      })
      if (id) await pool.query('UPDATE support_messages SET sent_at = now() WHERE id = $1', [id])
    } catch (error) {
      // лист не пішов — звернення в базі, людині не заважаємо
      console.error(`SUPPORT_MAIL_FAILED #${id ?? '—'} ${oneLine(error.code ?? '')} ${oneLine(error.message)}`)
    }
  }
  return { ok: true }
}

/** Звіт «Надіслати розробнику» (kind 'desktop', server/client-errors.js) — ще й листом на support@, якщо пошту налаштовано. */
export async function notifyCrash(entry, who) {
  if (!mailConfigured()) return
  const comment = entry.device?.comment
  const text = [
    `Що сталося: ${entry.message}`,
    comment ? `Що робила людина: ${comment}` : null,
    `Вид збою: ${entry.url ?? '—'}`,
    `Версія: ${entry.version ?? '—'}`,
    entry.device?.os ? `Windows: ${entry.device.os}` : null,
    who?.user ? `Акаунт: ${[fullName(who.user), who.user.email].filter(Boolean).join(', ')}` : null,
    entry.stack ? `\nТехнічні дані:\n${entry.stack}` : null,
  ]
    .filter((line) => line !== null)
    .join('\n')
  try {
    await sendMail({
      to: supportAddress(),
      ...(who?.user?.email ? { replyTo: who.user.email } : {}),
      subject: `Збій програми для Windows: ${oneLine(entry.message).slice(0, 70)}`,
      text,
    })
  } catch (error) {
    console.error(`CRASH_MAIL_FAILED ${oneLine(error.code ?? '')} ${oneLine(error.message)}`)
  }
}
