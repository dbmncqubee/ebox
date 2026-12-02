/**
 * ЕЛЕКТРОННИЙ ЧЕК (рішення власника 2026-11-18): у кожного нового чека — publicId (22 випадкові символи), за ним
 * покупець відкриває свій чек без входу: сторінка #/r/<publicId> (pages/receipt-public-page.jsx), сервер —
 * GET /api/public/receipt/<publicId> (server/ereceipt.js).
 * Надіслати — QR на екрані каси (покупець сканує телефоном) або посилання: Viber, Telegram, пошта, SMS (з пристрою
 * касира, без платних сервісів), «Поділитися» системи, «Скопіювати».
 */
import { API_BASE, apiFetch } from '@/lib/api'

const SITE = 'https://ebox.org.ua'

/** Новий секретний id чека: 16 випадкових байтів → 22 символи base64url. */
export function newPublicId() {
  const bytes = new Uint8Array(16)
  crypto.getRandomValues(bytes)
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

/** Посилання на чек для покупця (сайт EBox; у програмі для Windows — адреса сайту). */
export function receiptUrl(publicId) {
  const origin = API_BASE || (typeof window !== 'undefined' && window.location.protocol.startsWith('http') ? window.location.origin : SITE)
  return `${origin}/#/r/${encodeURIComponent(publicId)}`
}

/** Чек для сторінки покупця: { receipt, place } (place.layoutRaw — вигляд чека мережі). */
export const fetchPublicReceipt = (publicId) => apiFetch(`/api/public/receipt/${encodeURIComponent(publicId)}`)

/** Текст повідомлення з посиланням. */
export const shareText = (receipt, place) =>
  `Ваш чек${place?.storeName ? ` · ${place.storeName}` : ''} на ${String((receipt.total ?? 0).toFixed(2)).replace('.', ',')} грн: ${receiptUrl(receipt.publicId)}`

/** Чи відкриває програма посилання застосунків (viber:, mailto:, sms:) — стара програма для Windows (до 0.1.21) лише https. */
const openAppLinks = () => !(typeof window !== 'undefined' && window.ebox?.desktop && !window.ebox.openLinks)

/** Лист з чеком у поштовій програмі касира: to — пошта покупця ('' — адресу вводять там). '' — програма не відкриє mailto. */
export function emailLink(receipt, place, to = '') {
  if (!openAppLinks()) return ''
  // адресу не кодуємо повністю: «@» у mailto має лишитися як є
  const address = encodeURIComponent(to).replace(/%40/g, '@')
  return `mailto:${address}?subject=${encodeURIComponent('Ваш чек')}&body=${encodeURIComponent(shareText(receipt, place))}`
}

/** Посилання «надіслати» в застосунки (відкриваються на пристрої касира; отримувача він вибирає там). */
export function shareLinks(receipt, place, phone) {
  // стара програма для Windows (до 0.1.21) відкриває лише https — Viber, пошта й SMS там не спрацюють
  const appLinks = openAppLinks()
  const url = receiptUrl(receipt.publicId)
  const text = shareText(receipt, place)
  const digits = String(phone ?? '').replace(/\D/g, '')
  const full = digits.length === 10 ? `+38${digits}` : ''
  return [
    { key: 'viber', label: 'Viber', href: `viber://forward?text=${encodeURIComponent(text)}` },
    { key: 'telegram', label: 'Telegram', href: `https://t.me/share/url?url=${encodeURIComponent(url)}&text=${encodeURIComponent(`Ваш чек${place?.storeName ? ` · ${place.storeName}` : ''}`)}` },
    full && { key: 'sms', label: 'SMS', href: `sms:${full}?body=${encodeURIComponent(text)}` },
  ].filter((l) => l && (appLinks || l.href.startsWith('https:')))
}
