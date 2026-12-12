/**
 * ЕЛЕКТРОННИЙ ЧЕК (рішення власника 2026-11-18): у кожного нового чека — publicId (22 випадкові символи), за ним
 * покупець відкриває свій чек без входу: сторінка #/r/<publicId> (pages/receipt-public-page.jsx), сервер —
 * GET /api/public/receipt/<publicId> (server/ereceipt.js).
 * Надіслати — QR на екрані каси (покупець сканує телефоном) або посилання: Viber, SMS, пошта (листом від EBox) (з пристрою
 * касира, без платних сервісів), «Поділитися» системи, «Скопіювати».
 */
import { API_BASE, apiFetch } from '@/lib/api'
import { getAccountToken, getCurrentUser } from '@/lib/auth'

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

/**
 * Чек на пошту покупця — листом від EBox через сервер (Resend; власник 2026-12-12: «чек отправляй от нашего сервиса resend»,
 * «без вложенного чека»): у листі магазин, ФОП, сума й кнопка на сторінку чека. Помилка — ApiError з текстом для касира.
 */
export const mailReceipt = (publicId, email) =>
  apiFetch('/api/ereceipt/mail', { token: getAccountToken(getCurrentUser()?.id), body: { publicId, email }, timeout: 30_000 })

/** Посилання «надіслати» в застосунки (відкриваються на пристрої касира; отримувача він вибирає там). */
export function shareLinks(receipt, place, phone) {
  // стара програма для Windows (до 0.1.21) відкриває лише https — Viber, пошта й SMS там не спрацюють
  const appLinks = openAppLinks()
  const text = shareText(receipt, place)
  const digits = String(phone ?? '').replace(/\D/g, '')
  const full = digits.length === 10 ? `+38${digits}` : ''
  // Viber і SMS — на номер «Телефон для чека» (власник 2026-12-12: «кнопка смс и вайбер не доступна пока поле будет пустое»):
  // номера немає — кнопка є, але неактивна (href: null). Viber відкриває чат з цим номером і чернеткою тексту чека.
  if (!appLinks) return []
  return [
    { key: 'viber', label: 'Viber', href: full ? `viber://chat?number=${encodeURIComponent(full)}&draft=${encodeURIComponent(text)}` : null },
    { key: 'sms', label: 'SMS', href: full ? `sms:${full}?body=${encodeURIComponent(text)}` : null },
  ]
}
