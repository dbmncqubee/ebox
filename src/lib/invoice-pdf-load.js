/**
 * PDF-накладна в браузері: pdf.js — з нашого сервера (/ocr/pdfjs/<версія>/…, server/ocr-files.js), підвантажується лише
 * тоді, коли людина вибрала PDF; у збірку інтерфейсу (dist/) не входить. Файл нікуди не відправляється.
 *   PDF з текстом → слова з координатами → той самий розбір таблиці, що для фото (lib/invoice-pdf, lib/invoice-parse);
 *   скан (тексту немає) → сторінки картинками → розпізнавання, як фото (lib/invoice-import runOcr).
 */
import { MIN_TEXT_CHARS, pageViewport, pdfPageWords, textCharsOf } from '@/lib/invoice-pdf'
import { parseOcrPages } from '@/lib/invoice-parse'

/** Версія pdfjs-dist — частина адреси файлів (server/ocr-files.js; перевірка — scripts/invoice-selftest.mjs). */
export const PDF_VERSION = '6.5.438'
/** Більше сторінок не читаємо: накладна — це кілька аркушів, не каталог. */
export const MAX_PDF_PAGES = 12

let loading = null
function loadPdfjs() {
  const base = `${location.origin}/ocr/pdfjs/${PDF_VERSION}`
  loading ??= import(/* @vite-ignore */ `${base}/pdf.min.mjs`).then((pdfjs) => {
    pdfjs.GlobalWorkerOptions.workerSrc = `${base}/pdf.worker.min.mjs`
    return { pdfjs, base }
  })
  return loading.catch((err) => {
    loading = null
    throw err
  })
}

/** Сторінка → картинка (Blob) тієї ж ширини, що й слова (OCR_WIDTH), на білому тлі. */
async function renderPage(page, viewport, type, quality) {
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(viewport.width)
  canvas.height = Math.round(viewport.height)
  await page.render({ canvas, viewport, background: '#ffffff' }).promise
  return new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('Сторінку не намальовано'))), type, quality))
}

/**
 * PDF → { kind: 'text', parsed, images, pages } — таблицю знайдено в тексті (images — сторінки JPEG для вирізок рядків);
 * { kind: 'scan', images } — тексту немає чи таблиці в ньому немає: читати картинки (PNG) розпізнавачем.
 */
export async function readInvoicePdf(file) {
  const { pdfjs, base } = await loadPdfjs()
  const task = pdfjs.getDocument({
    data: new Uint8Array(await file.arrayBuffer()),
    cMapUrl: `${base}/cmaps/`,
    standardFontDataUrl: `${base}/standard_fonts/`,
    wasmUrl: `${base}/wasm/`,
    iccUrl: `${base}/iccs/`,
    // CSP сайту — без eval
    isEvalSupported: false,
  })
  const pdf = await task.promise
  try {
    const count = Math.min(pdf.numPages, MAX_PDF_PAGES)
    const pages = []
    const views = []
    for (let i = 1; i <= count; i += 1) {
      const page = await pdf.getPage(i)
      const viewport = pageViewport(page)
      views.push({ page, viewport })
      pages.push({ words: pdfPageWords(pdfjs, await page.getTextContent(), viewport), width: Math.round(viewport.width), height: Math.round(viewport.height), extra: [] })
    }
    const parsed = textCharsOf(pages) >= MIN_TEXT_CHARS ? parseOcrPages(pages) : null
    if (parsed?.lines.length) {
      const images = []
      for (const { page, viewport } of views) images.push(await renderPage(page, viewport, 'image/jpeg', 0.8))
      return { kind: 'text', parsed, images, pages: pages.map((p) => ({ width: p.width, height: p.height, angle: 0 })) }
    }
    const images = []
    for (const { page, viewport } of views) images.push(await renderPage(page, viewport, 'image/png'))
    return { kind: 'scan', images }
  } finally {
    task.destroy().catch(() => {})
  }
}
