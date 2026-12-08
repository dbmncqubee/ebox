/**
 * Підпис оновлень програми (аудит безпеки 2026-12-08, власник: «я хочу чтобы у нас безопасность была на высшем уровне»).
 *
 * Кожне оновлення — і установник (latest.json), і інтерфейс (web.json) — заверене ключем Ed25519. Секретний ключ лежить
 * ЛИШЕ на комп’ютері, з якого випускаємо (~/.ebox/desktop-sign-key.pem, не в git і не на сервері); тут — відкритий.
 * Програма ставить лише те, що заверене: навіть якщо зламають сервер чи вкрадуть ключ завантаження, підробку
 * на каси не встановити.
 *
 * Підписується не JSON «як є», а рівно цей текст (поля в незмінному порядку) — однаково і під час підпису, і під час
 * перевірки. «kind» не дає видати підпис інтерфейсу за підпис установника й навпаки; версія / builtAt у підписі —
 * старе заверене оновлення не видати за нове (програма бере лише новіше).
 */
const crypto = require('node:crypto')

/** Відкриті ключі (SPKI, base64). Новий ключ — дописати сюди, випустити програму, і лише потім підписувати новим. */
const PUBLIC_KEYS = ['MCowBQYDK2VwAyEANlSJ2alk1EUclVzUKHVUsWB2GqYlNd9QXq30nA0HOKQ=']

const keys = PUBLIC_KEYS.map((der) => crypto.createPublicKey({ key: Buffer.from(der, 'base64'), format: 'der', type: 'spki' }))

/** Текст, що підписується, для установника: latest.json { version, file, size, sha512 }. */
const installerPayload = (info) =>
  JSON.stringify(['ebox-installer', String(info?.version ?? ''), String(info?.file ?? ''), Number(info?.size ?? 0), String(info?.sha512 ?? '')])

/** Текст, що підписується, для інтерфейсу: web-manifest.json { id, builtAt, shell, version, files: [{ path, size, sha256 }] }. */
const webPayload = (manifest) =>
  JSON.stringify([
    'ebox-web',
    String(manifest?.id ?? ''),
    String(manifest?.builtAt ?? ''),
    Number(manifest?.shell ?? 1),
    String(manifest?.version ?? ''),
    (Array.isArray(manifest?.files) ? manifest.files : []).map((f) => [String(f?.path ?? ''), Number(f?.size ?? 0), String(f?.sha256 ?? '')]),
  ])

/** Підпис (base64) пасує до тексту хоч одним із наших ключів. */
function verified(payload, signature) {
  if (typeof signature !== 'string' || !signature) return false
  let sig
  try {
    sig = Buffer.from(signature, 'base64')
  } catch {
    return false
  }
  return keys.some((key) => {
    try {
      return crypto.verify(null, Buffer.from(payload, 'utf8'), key, sig)
    } catch {
      return false
    }
  })
}

const installerSigned = (info) => verified(installerPayload(info), info?.signature)
const webSigned = (manifest) => verified(webPayload(manifest), manifest?.signature)

module.exports = { PUBLIC_KEYS, installerPayload, webPayload, installerSigned, webSigned }
