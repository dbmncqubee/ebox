/**
 * Фоновий потік підготовки фото товару (lib/image.js → prepareProductPhoto): не гальмує сторінку, і таких потоків
 * кілька — фото з Excel / архіву готуються паралельно на всіх ядрах (рішення власника 2026-11-20: «дуже довго»).
 * Файл → WebP, довша сторона не більше side (800px), + sha256 (id фото «ph:…»). WebP на третину легший за JPEG
 * (рішення власника 2026-11-24); браузер не вміє його записувати (Safari дає PNG) — JPEG.
 * Готове фото до side, яке від перестискання майже не полегшає (JPEG — до 15%), — як є. Готовий WebP до side лишається
 * тим самим файлом майже завжди (перестискаємо, лише якщо він полегшає більш ніж на 40% — це WebP без втрат чи з якістю
 * під 100): вивантажене з EBox і завантажене назад не змінюється, хоч якість нових фото й знизили з 0,8 до 0,7 (2026-12-03) —
 * інакше всі старі фото після кожного «вивантажити → завантажити» ставали б новими файлами й перезаливались на сервер.
 */

const KEEP_RATIO = 0.85
const KEEP_RATIO_WEBP = 0.6
// сервер бере фото до 400 КБ (server/photos.js UPLOAD_MAX); більше 350 КБ — перестискаємо з меншою якістю (рідкість: зазвичай 30–120 КБ)
const SOFT_MAX = 350 * 1024
const SMALLER_QUALITY = 0.5

async function sha256(buffer) {
  const digest = await crypto.subtle.digest('SHA-256', buffer)
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

self.onmessage = async ({ data }) => {
  const { id, file, side, quality, noHash } = data
  try {
    const bitmap = await createImageBitmap(file)
    const scale = Math.min(1, side / Math.max(bitmap.width, bitmap.height))
    const width = Math.max(1, Math.round(bitmap.width * scale))
    const height = Math.max(1, Math.round(bitmap.height * scale))
    const canvas = new OffscreenCanvas(width, height)
    const context = canvas.getContext('2d')
    context.fillStyle = '#ffffff' // прозорий PNG не стане чорним
    context.fillRect(0, 0, width, height)
    context.imageSmoothingQuality = 'high'
    context.drawImage(bitmap, 0, 0, width, height)
    bitmap.close()
    let blob = await canvas.convertToBlob({ type: 'image/webp', quality })
    if (blob.type !== 'image/webp') blob = await canvas.convertToBlob({ type: 'image/jpeg', quality })
    const ready = scale === 1 && (file.type === 'image/jpeg' || file.type === 'image/webp')
    if (ready && file.size <= SOFT_MAX && blob.size > file.size * (file.type === 'image/webp' ? KEEP_RATIO_WEBP : KEEP_RATIO)) blob = new Blob([await file.arrayBuffer()], { type: file.type })
    if (blob.size > SOFT_MAX) {
      blob = await canvas.convertToBlob({ type: 'image/webp', quality: SMALLER_QUALITY })
      if (blob.type !== 'image/webp') blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: SMALLER_QUALITY })
    }
    // noHash — архів фото (lib/photos.js): id фото вже відомий, рахувати не треба
    self.postMessage({ id, blob, hash: noHash ? '' : await sha256(await blob.arrayBuffer()) })
  } catch (error) {
    self.postMessage({ id, error: String(error?.message || error) })
  }
}
