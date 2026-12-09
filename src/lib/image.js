/**
 * Подготовка фото профиля: проверка файла, обрезка по центру в квадрат и уменьшение
 * до 256×256px (WebP). Так фото весит несколько килобайт и одинаково выглядит в кружке.
 */

export const AVATAR_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif']
export const AVATAR_MAX_BYTES = 5 * 1024 * 1024
const AVATAR_SIZE = 256

export class ImageError extends Error {
  constructor(message, code) {
    super(message)
    this.name = 'ImageError'
    this.code = code
  }
}

function loadImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file)
    const image = new Image()
    image.onload = () => {
      URL.revokeObjectURL(url)
      resolve(image)
    }
    image.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new ImageError('Не вдалося прочитати зображення. Спробуйте інший файл.', 'UNREADABLE'))
    }
    image.src = url
  })
}

/**
 * Полотно → data-URL WebP: за тієї самої якості на третину легший за JPEG (рішення власника 2026-11-24).
 * Safari не вміє записувати WebP (мовчки дає PNG) — там JPEG.
 */
function photoDataUrl(canvas, jpegQuality, webpQuality = 0.8) {
  const webp = canvas.toDataURL('image/webp', webpQuality)
  return webp.startsWith('data:image/webp') ? webp : canvas.toDataURL('image/jpeg', jpegQuality)
}

/** Файл → data-URL квадратного фото 256×256 (центральная часть фото). */
export async function fileToAvatarDataUrl(file) {
  if (!AVATAR_TYPES.includes(file.type)) {
    throw new ImageError('Підходять лише JPG, PNG, WebP або GIF', 'TYPE')
  }
  if (file.size > AVATAR_MAX_BYTES) {
    throw new ImageError('Файл завеликий — максимум 5 МБ', 'SIZE')
  }

  const image = await loadImage(file)
  const side = Math.min(image.naturalWidth, image.naturalHeight)
  const sx = (image.naturalWidth - side) / 2
  const sy = (image.naturalHeight - side) / 2

  const canvas = document.createElement('canvas')
  canvas.width = AVATAR_SIZE
  canvas.height = AVATAR_SIZE
  const context = canvas.getContext('2d')
  // прозрачный PNG не станет чёрным: подкладываем белый фон
  context.fillStyle = '#ffffff'
  context.fillRect(0, 0, AVATAR_SIZE, AVATAR_SIZE)
  context.imageSmoothingQuality = 'high'
  context.drawImage(image, sx, sy, side, side, 0, 0, AVATAR_SIZE, AVATAR_SIZE)
  return photoDataUrl(canvas, 0.85)
}

/* ---------- фото товару ---------- */

export const PRODUCT_PHOTO_MAX_BYTES = 10 * 1024 * 1024
const PRODUCT_PHOTO_SIDE = 800
/*
 * Якість WebP фото товару — 0,7 (було 0,8; власник 2026-12-03: «щоб фото мало важило — і на сервері, і на комп’ютері»):
 * на око різниці немає (перевірено на фото запчастин), а файл на чверть легший. Розмір (до 800px) лишили — фото відкривають
 * на весь екран. Уже збережені фото не перестискаються: готовий WebP до 800px лишається тим самим файлом (photo-worker.js).
 */
const PRODUCT_PHOTO_QUALITY = 0.7

/**
 * Файл → data-URL WebP без обрізки: довша сторона — не більше 800px.
 * Так фото товару важить ~10–30 КБ.
 */
export async function fileToProductPhoto(file) {
  if (!AVATAR_TYPES.includes(file.type)) {
    throw new ImageError(`«${file.name}»: підходять лише JPG, PNG, WebP або GIF`, 'TYPE')
  }
  if (file.size > PRODUCT_PHOTO_MAX_BYTES) {
    throw new ImageError(`«${file.name}»: файл завеликий — максимум 10 МБ`, 'SIZE')
  }

  const image = await loadImage(file)
  const scale = Math.min(1, PRODUCT_PHOTO_SIDE / Math.max(image.naturalWidth, image.naturalHeight))
  const width = Math.max(1, Math.round(image.naturalWidth * scale))
  const height = Math.max(1, Math.round(image.naturalHeight * scale))

  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')
  context.fillStyle = '#ffffff' // прозорий PNG не стане чорним
  context.fillRect(0, 0, width, height)
  context.imageSmoothingQuality = 'high'
  context.drawImage(image, 0, 0, width, height)
  const url = photoDataUrl(canvas, 0.8, PRODUCT_PHOTO_QUALITY)
  // сервер бере фото до 400 КБ (server/photos.js): більше 350 КБ (data-URL ≈ 4/3 байтів) — з меншою якістю
  return url.length * 0.75 > 350 * 1024 ? photoDataUrl(canvas, 0.5, 0.5) : url
}

/* ---------- багато фото одразу (Excel / архів): фонові потоки ---------- */

let pool = null
let poolBroken = false
let nextId = 0
const waiting = new Map() // id → { resolve, reject }

/**
 * Скільки фото готувати одночасно: стільки фонових потоків, скільки ядер мінус одне (2–12). Було до 8: на 16 ядрах 12 потоків
 * готують фото в ~1,4 раза швидше (98 проти 71 фото/с; власник 2026-12-06 «чтобы все намного быстрее работало»).
 */
export const photoThreads = () => Math.max(2, Math.min(12, (globalThis.navigator?.hardwareConcurrency || 4) - 1))

function workers() {
  if (pool || poolBroken) return pool
  try {
    if (typeof Worker === 'undefined' || typeof OffscreenCanvas === 'undefined') throw new Error('no workers')
    pool = Array.from({ length: photoThreads() }, () => {
      const worker = new Worker(new URL('./photo-worker.js', import.meta.url), { type: 'module' })
      worker.onmessage = ({ data }) => {
        const job = waiting.get(data.id)
        if (!job) return
        waiting.delete(data.id)
        worker.busy--
        if (data.error) job.reject(new ImageError(data.error, 'UNREADABLE'))
        else job.resolve({ blob: data.blob, hash: data.hash })
      }
      worker.onerror = () => {
        // потік не запустився (старий браузер) — далі все на сторінці
        poolBroken = true
        pool = null
        for (const job of waiting.values()) job.fallback()
        waiting.clear()
      }
      worker.busy = 0
      return worker
    })
  } catch {
    poolBroken = true
    pool = null
  }
  return pool
}

async function onPage(file) {
  const dataUrl = await fileToProductPhoto(file)
  const blob = await (await fetch(dataUrl)).blob()
  const digest = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer())
  return { blob, hash: [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('') }
}

/**
 * Архів фото на пристрої (lib/photos.js, «Фото товарів без інтернету» вимкнено): фото → сильно стиснене (WebP до 400px,
 * якість 0,5 — у 4–8 разів менше) у фоновому потоці. Без потоків (старий браузер) — фото як є.
 */
export const ARCHIVE_PHOTO_SIDE = 400
export function shrinkPhoto(blob) {
  const list = workers()
  if (!list) return Promise.resolve(blob)
  return new Promise((resolve) => {
    const id = ++nextId
    const worker = list.reduce((a, b) => (b.busy < a.busy ? b : a))
    worker.busy++
    waiting.set(id, {
      // стиснене вийшло більшим (дрібне фото) — лишаємо як було
      resolve: (result) => resolve(result.blob.size < blob.size ? result.blob : blob),
      reject: () => resolve(blob),
      fallback: () => resolve(blob),
    })
    worker.postMessage({ id, file: blob, side: ARCHIVE_PHOTO_SIDE, quality: 0.5, noHash: true })
  })
}

/**
 * Файл фото товару → { blob: WebP до 800px, hash: sha256 } — у фоновому потоці (паралельно на всіх ядрах),
 * без потоків — на сторінці, як fileToProductPhoto. Для lib/photos storePhoto(blob, hash).
 */
export function prepareProductPhoto(file) {
  if (!AVATAR_TYPES.includes(file.type)) {
    return Promise.reject(new ImageError(`«${file.name}»: підходять лише JPG, PNG, WebP або GIF`, 'TYPE'))
  }
  if (file.size > PRODUCT_PHOTO_MAX_BYTES) {
    return Promise.reject(new ImageError(`«${file.name}»: файл завеликий — максимум 10 МБ`, 'SIZE'))
  }
  const list = workers()
  if (!list) return onPage(file)
  return new Promise((resolve, reject) => {
    const id = ++nextId
    const worker = list.reduce((a, b) => (b.busy < a.busy ? b : a))
    worker.busy++
    waiting.set(id, {
      resolve,
      reject: (err) => reject(err.message ? new ImageError(`«${file.name}»: не вдалося прочитати зображення`, 'UNREADABLE') : err),
      fallback: () => onPage(file).then(resolve, reject),
    })
    worker.postMessage({ id, file, side: PRODUCT_PHOTO_SIDE, quality: PRODUCT_PHOTO_QUALITY })
  })
}
