/**
 * Фоновий потік підготовки фото товару (lib/image.js → prepareProductPhoto): не гальмує сторінку, і таких потоків
 * кілька — фото з Excel / архіву готуються паралельно на всіх ядрах (рішення власника 2026-11-20: «дуже довго»).
 * Файл → JPEG, довша сторона не більше side (800px), + sha256 (id фото «ph:…»).
 * Готовий JPEG, що вже не більший за side і легкий, — береться як є, без розпаковки й перестискання.
 */

/** Розміри JPEG із заголовка (маркер SOF) без розпаковки → { width, height } | null. */
function jpegSize(bytes) {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return null
  let i = 2
  while (i + 9 < bytes.length) {
    if (bytes[i] !== 0xff) return null
    const marker = bytes[i + 1]
    const length = (bytes[i + 2] << 8) | bytes[i + 3]
    // SOF0–SOF15, крім DHT (C4), JPG (C8), DAC (CC)
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return { height: (bytes[i + 5] << 8) | bytes[i + 6], width: (bytes[i + 7] << 8) | bytes[i + 8] }
    }
    i += 2 + length
  }
  return null
}

async function sha256(buffer) {
  const digest = await crypto.subtle.digest('SHA-256', buffer)
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

self.onmessage = async ({ data }) => {
  const { id, file, side, quality, keepBytes } = data
  try {
    const original = await file.arrayBuffer()
    const size = file.type === 'image/jpeg' && file.size <= keepBytes ? jpegSize(new Uint8Array(original)) : null
    if (size && size.width > 0 && Math.max(size.width, size.height) <= side) {
      self.postMessage({ id, blob: new Blob([original], { type: 'image/jpeg' }), hash: await sha256(original) })
      return
    }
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
    const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality })
    self.postMessage({ id, blob, hash: await sha256(await blob.arrayBuffer()) })
  } catch (error) {
    self.postMessage({ id, error: String(error?.message || error) })
  }
}
