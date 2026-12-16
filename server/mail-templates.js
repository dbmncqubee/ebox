/**
 * Листи EBox (власник 2026-12-08; вигляд — макети .design-preview/email-2026-12-08, «letter-*»): простий HTML із таблиць і
 * вбудованих стилів (поштові програми не читають CSS сайту) + звичайний текст. Значок — картинка public/mail-icon.png (той самий
 * значок-«вихованець» «Бриз» з очима й усмішкою, з favicon.svg, малює scripts/make-icon.cjs; до 2026-12-09 — біла «E»; літера, зібрана стилями, у Gmail з’їжджала — власник 2026-12-09: «почему иконка такая кривая?»).
 * Шрифт — Inter, як у всій програмі (власник 2026-12-09: «такой шрифт везде использовать как тут», також у листах), файли —
 * public/fonts. Gmail чужих шрифтів не вантажить і показує запасний системний; Apple Mail, iPhone, Outlook для Mac, Thunderbird — Inter.
 * Кожна функція → { subject, html, text }.
 */
const esc = (value) =>
  String(value ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch])

/** Адреса сайту для посилань у листах (на Railway — APP_URL, типово ebox.org.ua). */
export const appUrl = () => String(process.env.APP_URL || 'https://ebox.org.ua').replace(/\/+$/, '')

const FOOTER = 'EBox — каса й облік товару · ebox.org.ua. Лист надіслано автоматично — відповідати на нього не потрібно.'

/** Спільна «рамка» листа. code — великий код; button — { label, href }. */
function letter({ title, text, code, button, after }) {
  const font = "'Inter','Inter Variable',-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif"
  const fonts = `${appUrl()}/fonts`
  const html = `<!doctype html>
<html lang="uk"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title>
<style>
@font-face{font-family:'Inter';font-style:normal;font-weight:100 900;font-display:swap;src:url(${fonts}/inter-cyrillic-wght-normal.woff2) format('woff2');unicode-range:U+0301,U+0400-045F,U+0490-0491,U+04B0-04B1,U+2116}
@font-face{font-family:'Inter';font-style:normal;font-weight:100 900;font-display:swap;src:url(${fonts}/inter-latin-wght-normal.woff2) format('woff2');unicode-range:U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD}
</style></head>
<body style="margin:0;padding:0;background:#f4f4f5">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f4f5"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:20px"><tr><td style="padding:32px 28px;font-family:${font};color:#09090b">
<table role="presentation" cellpadding="0" cellspacing="0"><tr>
<td style="width:28px;height:28px;line-height:0"><img src="${appUrl()}/mail-icon.png" width="28" height="28" alt="EBox" style="display:block;width:28px;height:28px;border:0;border-radius:8px"></td>
<td style="padding-left:8px;font-size:16px;font-weight:700;letter-spacing:-0.2px">EBox</td>
</tr></table>
<h1 style="margin:24px 0 0;font-size:24px;line-height:32px;font-weight:600">${esc(title)}</h1>
<p style="margin:16px 0 0;font-size:16px;line-height:24px;color:#3f3f46">${esc(text)}</p>
${code ? `<div style="margin:24px 0 0;padding:16px 0;background:#f4f4f5;border-radius:20px;text-align:center;font-family:${font};font-variant-numeric:tabular-nums;font-size:32px;line-height:40px;font-weight:600;letter-spacing:8px">${esc(code)}</div>` : ''}
${
  button
    ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:24px 0 0"><tr><td style="border-radius:20px;background:#2457e6;background-image:linear-gradient(135deg,#3a8dff,#2457e6)"><a href="${esc(button.href)}" style="display:inline-block;padding:0 20px;line-height:40px;color:#ffffff;font-family:${font};font-size:14px;font-weight:600;text-decoration:none">${esc(button.label)}</a></td></tr></table>
<p style="margin:12px 0 0;font-size:12px;line-height:18px;color:#a1a1aa">Кнопка не працює? Скопіюйте адресу в браузер:<br><span style="color:#71717a;word-break:break-all">${esc(button.href)}</span></p>`
    : ''
}
<p style="margin:24px 0 0;font-size:14px;line-height:20px;color:#71717a">${esc(after)}</p>
<hr style="margin:24px 0 0;border:0;border-top:1px solid #e4e4e7">
<p style="margin:16px 0 0;font-size:12px;line-height:18px;color:#a1a1aa">${esc(FOOTER)}</p>
</td></tr></table>
</td></tr></table>
</body></html>`
  const textBody = [title, '', text, code ? `\n${code}\n` : null, button ? `${button.label}: ${button.href}\n` : null, after, '', '—', FOOTER]
    .filter((line) => line !== null)
    .join('\n')
  return { html, text: textBody }
}

/** Активація акаунта після реєстрації (код 30 хв). */
export function activateLetter({ code }) {
  return {
    subject: `Код активації EBox: ${code}`,
    ...letter({
      title: 'Підтвердіть пошту',
      text: 'Вітаємо в EBox! Щоб активувати акаунт, введіть цей код на сторінці реєстрації:',
      code,
      after: 'Код діє 30 хвилин. Якщо ви не реєструвались в EBox — просто ігноруйте цей лист.',
    }),
  }
}

/** Вхід з нового пристрою (код 10 хв). device — «Chrome · Windows». */
export function loginLetter({ code, device }) {
  return {
    subject: `Код для входу в EBox: ${code}`,
    ...letter({
      title: 'Код для входу',
      text: `Хтось входить у ваш акаунт EBox з нового пристрою${device ? ` (${device})` : ''}. Якщо це ви — введіть код:`,
      code,
      after: 'Код діє 10 хвилин. Якщо це не ви — не передавайте код нікому й змініть пароль: його, ймовірно, хтось знає.',
    }),
  }
}

/** Нова пошта акаунта (код 30 хв) — на НОВУ адресу. */
export function emailChangeLetter({ code, name }) {
  return {
    subject: `Код для зміни пошти EBox: ${code}`,
    ...letter({
      title: 'Зміна пошти',
      text: `Цю адресу вказали як нову пошту акаунта EBox${name ? ` «${name}»` : ''}. Щоб підтвердити, введіть код:`,
      code,
      after: 'Код діє 30 хвилин. Якщо це не ви — ігноруйте лист, пошта не зміниться.',
    }),
  }
}

/** Зміна пошти, крок 1 — код на ТЕПЕРІШНЮ пошту (аудит безпеки 2026-12-09: самого входу замало, щоб забрати акаунт). */
export function emailOldLetter({ code, name, newEmail }) {
  return {
    subject: `Код для зміни пошти EBox: ${code}`,
    ...letter({
      title: 'Зміна пошти',
      text: `Хтось хоче змінити пошту акаунта EBox${name ? ` «${name}»` : ''} на ${newEmail}. Якщо це ви — введіть код:`,
      code,
      after: 'Код діє 30 хвилин. Якщо це не ви — не вводьте код і змініть пароль: хтось має доступ до вашого акаунта.',
    }),
  }
}

/** Код для зміни пароля в «Безпеці» (власник 2026-12-09). */
export function passwordLetter({ code, name }) {
  return {
    subject: `Код для зміни пароля EBox: ${code}`,
    ...letter({
      title: 'Зміна пароля',
      text: `Хтось хоче змінити пароль акаунта EBox${name ? ` «${name}»` : ''}. Якщо це ви — введіть код:`,
      code,
      after: 'Код діє 10 хвилин. Якщо це не ви — нічого не робіть, пароль не зміниться.',
    }),
  }
}

/** Пошту змінено — на СТАРУ адресу, з кнопкою «Це був не я» (7 днів). */
export function emailChangedLetter({ name, newEmail, undoUrl }) {
  return {
    subject: 'Пошту акаунта EBox змінено',
    ...letter({
      title: 'Пошту змінено',
      text: `Пошта акаунта EBox${name ? ` «${name}»` : ''} тепер ${newEmail}. Коди входу й посилання для пароля приходитимуть туди.`,
      button: { label: 'Це був не я — повернути пошту', href: undoUrl },
      after: 'Кнопка діє 7 днів: поверне цю пошту й попросить задати новий пароль. Якщо пошту змінили ви — нічого робити не потрібно.',
    }),
  }
}

/** Відновлення пароля (посилання 30 хв, одноразове). */
export function resetLetter({ email, url }) {
  return {
    subject: 'Відновлення пароля EBox',
    ...letter({
      title: 'Новий пароль',
      text: `Ви попросили відновити пароль до акаунта ${email}. Натисніть кнопку й задайте новий:`,
      button: { label: 'Задати новий пароль', href: url },
      after: 'Посилання діє 30 хвилин і спрацює один раз. Якщо ви не просили — нічого не робіть, пароль лишиться старим.',
    }),
  }
}

const dateUa = (date) => new Intl.DateTimeFormat('uk-UA', { day: 'numeric', month: 'long', timeZone: 'Europe/Kyiv' }).format(new Date(date))

/** Запрошення працівника (посилання 7 днів). inviter — «Петренко Олена», network — назва чи '', places — «Магазин, Склад», role — «Продавець». */
/** Власник просить касира додати свій ключ КЕП (server/cashier-keys.js). */
export function cashierKeyLetter({ owner, network, url, expiresAt }) {
  return {
    subject: `${owner || 'Власник'} просить додати ваш ключ касира${network ? ` — «${network}»` : ''}`,
    ...letter({
      title: 'Ключ касира',
      text: `${owner || 'Власник'} просить вас додати свій ключ КЕП касира${network ? ` для «${network}»` : ''}: тоді чеки будуть від вашого імені. Файл ключа й пароль бачите лише ви.`,
      button: { label: 'Додати ключ', href: url },
      after: `Посилання діє до ${dateUa(expiresAt)} і спрацює один раз. Не чекали цього листа — просто ігноруйте його.`,
    }),
  }
}

export function inviteLetter({ inviter, network, places, role, url, expiresAt }) {
  const where = [network ? `у мережі «${network}»` : 'в EBox', places ? `: ${places}` : '', role ? ` · ${role}` : ''].join('')
  return {
    subject: `${inviter || 'Власник'} запрошує вас в EBox${network ? ` — «${network}»` : ''}`,
    ...letter({
      title: 'Запрошення на роботу',
      text: `${inviter || 'Власник'} запрошує вас працювати ${where}. Натисніть кнопку й створіть пароль — і одразу зможете працювати.`,
      button: { label: 'Створити пароль', href: url },
      after: `Посилання діє до ${dateUa(expiresAt)} і спрацює один раз. Не чекали цього листа — просто ігноруйте його.`,
    }),
  }
}

/** Нагадування працівнику про зміну (server/shift-notices.js) — тим, хто не ввімкнув сповіщень на телефоні. path — «/#/networks/…/schedule». */
export function shiftLetter({ title, text, path }) {
  return {
    subject: [title, text].filter(Boolean).join(': '),
    ...letter({
      title,
      text: text || 'Гарного відпочинку!',
      button: { label: 'Відкрити графік', href: `${appUrl()}${path}` },
      after: 'Можна отримувати це сповіщенням на телефон, а не листом, або вимкнути зовсім: «Налаштування» → «Сповіщення».',
    }),
  }
}

/**
 * Електронний чек покупцю (власник 2026-12-12: «на почту приходит сообщение от EBox … название магазина сперва потом фоп сумму
 * чека … но без вложенного чека»): лист від EBox, у темі й тексті — магазин, ФОП, сума; сам чек — на сторінці за кнопкою
 * (там же «Перевірити в ДПС»). place — адреса точки з ДПС (без ДПС — назва магазину); subject — ФОП / організація з ДПС; total — «245,00 ₴»; date — «12.12.2026 14:05».
 */
export function receiptLetter({ place, subject, total, date, number, url, fiscal = true }) {
  const who = [place, subject].filter(Boolean).join(' · ')
  // «ФОП Тест Т.Т.» уже з крапкою — другої не ставимо
  const lead = who ? (who.endsWith('.') ? who : `${who}.`) : 'Магазин.'
  return {
    subject: `${who ? `${who} · ` : ''}чек на ${total}`,
    ...letter({
      title: fiscal ? 'Ваш фіскальний чек' : 'Ваш чек',
      text: `${lead} Сума ${total}${date ? `, ${date}` : ''}${number ? `, чек №${number}` : ''}.`,
      button: { label: 'Відкрити чек', href: url },
      // нефіскальний (тестова каса) — без кнопки ДПС на сторінці, тож і в листі про неї ні слова
      after: fiscal ? 'Чек надіслано на прохання покупця. На сторінці чека — кнопка «Перевірити в ДПС».' : 'Чек надіслано на прохання покупця. Це тестовий чек, не фіскальний.',
    }),
  }
}
