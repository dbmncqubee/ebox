/**
 * Розпізнавання фото накладної в самому телефоні — безкоштовно, без нейромереж у хмарі (власник 2026-12-12: «а можно чтобы
 * не нейросеть читала? очень дорого … просто какие-то елементы работы с фото считывание текста»): tesseract.js (WebAssembly),
 * мови українська + англійська. Файли розпізнавача — з нашого сервера (/ocr/…, server/ocr-files.js), завантажуються лише
 * тоді, коли людина вперше читає накладну; мови браузер кешує в себе. Фото нікуди не відправляється.
 */
import { OCR_WIDTH, toGray } from '@/lib/invoice-image'
import { readInvoicePages, wordsOfBlocks } from '@/lib/invoice-read'

/** Версія tesseract.js — частина адреси файлів (server/ocr-files.js; перевірка — scripts/invoice-selftest.mjs). */
export const OCR_VERSION = '7.0.0'

const abortError = () => Object.assign(new Error('Скасовано'), { name: 'AbortError' })
const nextFrame = () => new Promise((resolve) => setTimeout(resolve, 0))

/** Фото → сірий шириною до OCR_WIDTH (поворот з EXIF враховано). */
async function grayOf(file) {
  const probe = await createImageBitmap(file, { imageOrientation: 'from-image' })
  const width = Math.min(OCR_WIDTH, probe.width)
  const height = Math.round((probe.height * width) / probe.width)
  probe.close?.()
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image', resizeWidth: width, resizeHeight: height, resizeQuality: 'high' })
  const canvas = new OffscreenCanvas(width, height)
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, width, height)
  ctx.drawImage(bitmap, 0, 0)
  bitmap.close?.()
  return toGray(ctx.getImageData(0, 0, width, height))
}

/** Сірий / чорно-біле → картинка (Blob). */
async function blobOf({ width, height, data }, type, quality) {
  const canvas = new OffscreenCanvas(width, height)
  const ctx = canvas.getContext('2d')
  const img = ctx.createImageData(width, height)
  for (let i = 0, j = 0; i < data.length; i += 1, j += 4) {
    img.data[j] = img.data[j + 1] = img.data[j + 2] = data[i]
    img.data[j + 3] = 255
  }
  ctx.putImageData(img, 0, 0)
  return canvas.convertToBlob({ type, quality })
}

async function createOcrWorker() {
  // збірка для браузера — один об’єкт за замовчуванням
  const mod = await import('tesseract.js/dist/tesseract.esm.min.js')
  const { createWorker } = mod.default ?? mod
  const base = `${location.origin}/ocr/${OCR_VERSION}`
  return createWorker(['ukr', 'eng'], 1, {
    workerPath: `${base}/worker.min.js`,
    corePath: `${base}/core`,
    langPath: `${base}/lang`,
    gzip: true,
  })
}

/**
 * Прочитати сторінки (File[]). onProgress({ page, pages, rows }); onPageImage(i, blob, { width, height }) — вирівняна сторінка
 * (JPEG, для вирізок рядків на сторінці перевірки). → { header, lines, found, pages }.
 */
export async function readInvoicePhotos(files, { onProgress, onPageImage, signal } = {}) {
  const grays = []
  for (const file of files) {
    if (signal?.aborted) throw abortError()
    grays.push(await grayOf(file))
    await nextFrame()
  }
  const worker = await createOcrWorker()
  const abort = () => worker.terminate()
  signal?.addEventListener('abort', abort)
  try {
    let binBlob = null
    return await readInvoicePages(grays, {
      signal,
      onProgress,
      onPage: async (i, prepared) => {
        const { width, height } = prepared.gray
        await onPageImage?.(i, await blobOf(prepared.gray, 'image/jpeg', 0.8), { width, height })
        const data = new Uint8ClampedArray(width * height)
        for (let k = 0; k < data.length; k += 1) data[k] = prepared.bin[k] ? 0 : 255
        binBlob = await blobOf({ width, height, data }, 'image/png')
      },
      recognize: async (page, { psm, rect }) => {
        await worker.setParameters({ tessedit_pageseg_mode: psm, preserve_interword_spaces: '1' })
        const { data } = await worker.recognize(binBlob, rect ? { rectangle: rect } : {}, { blocks: true, text: false })
        if (signal?.aborted) throw abortError()
        return wordsOfBlocks(data.blocks)
      },
    })
  } finally {
    signal?.removeEventListener('abort', abort)
    worker.terminate().catch(() => {})
  }
}
