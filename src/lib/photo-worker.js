/**
 * Фоновий потік підготовки фото товару (lib/image.js → prepareProductPhoto): не гальмує сторінку, і таких потоків
 * кілька — фото з Excel / архіву готуються паралельно на всіх ядрах (рішення власника 2026-11-20: «дуже довго»).
 * Файл → WebP, довша сторона не більше side (800px), + sha256 (id фото «ph:…»). WebP на третину легший за JPEG
 * (рішення власника 2026-11-24); браузер не вміє його записувати (Safari дає PNG) — JPEG.
 * Готове фото до side, яке від перестискання майже не полегшає (до 15%), — як є: вивантажене з EBox і завантажене
 * назад лишається тим самим файлом.
 */

const KEEP_RATIO = 0.85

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
    if (ready && blob.size > file.size * KEEP_RATIO) blob = new Blob([await file.arrayBuffer()], { type: file.type })
    // noHash — архів фото (lib/photos.js): id фото вже відомий, рахувати не треба
    self.postMessage({ id, blob, hash: noHash ? '' : await sha256(await blob.arrayBuffer()) })
  } catch (error) {
    self.postMessage({ id, error: String(error?.message || error) })
  }
}
