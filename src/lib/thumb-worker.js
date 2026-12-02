/**
 * Фоновий потік мініатюр (lib/photos.js, «мініатюри для списків»): фото товару → квадрат side×side з середини (як
 * object-cover у квадраті 40px), WebP (браузер не вміє WebP — JPEG). Маленька копія декодується миттєво, тож рядок
 * таблиці з’являється одразу з фото, а не спершу з порожнім квадратиком.
 */
self.onmessage = async ({ data }) => {
  const { id, blob, side } = data
  try {
    const full = await createImageBitmap(blob)
    const edge = Math.min(full.width, full.height)
    const bitmap = await createImageBitmap(full, Math.floor((full.width - edge) / 2), Math.floor((full.height - edge) / 2), edge, edge, {
      resizeWidth: side,
      resizeHeight: side,
      resizeQuality: 'high',
    })
    full.close()
    const canvas = new OffscreenCanvas(side, side)
    canvas.getContext('2d').drawImage(bitmap, 0, 0)
    bitmap.close()
    let out = await canvas.convertToBlob({ type: 'image/webp', quality: 0.82 })
    if (out.type !== 'image/webp') out = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.85 })
    self.postMessage({ id, blob: out })
  } catch (error) {
    self.postMessage({ id, error: String(error?.message || error) })
  }
}
