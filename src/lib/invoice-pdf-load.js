/**
 * PDF-накладна в браузері: pdf.js — з нашого сервера (/ocr/pdfjs/<версія>/…, server/ocr-files.js), підвантажується лише
 * тоді, коли людина вибрала PDF; у збірку інтерфейсу (dist/) не входить. Файл нікуди не відправляється.
 * Читаємо лише PDF з текстом (вивантажений з програми постачальника): слова з координатами → рядки клітинок
 * (lib/invoice-pdf) → той самий розбір, що й для Excel (lib/invoice-parse). Скан (лише картинка) не читаємо.
 */
import { MIN_TEXT_CHARS, pageViewport, pdfPageWords, pdfRows, textCharsOf } from '@/lib/invoice-pdf'
import { parseInvoiceRows } from '@/lib/invoice-parse'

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

/** PDF → { kind: 'text', parsed } (parsed — як parseInvoiceRows) або { kind: 'scan' } — тексту немає. */
export async function readInvoicePdf(file) {
  const { pdfjs, base } = await loadPdfjs()
  const task = pdfjs.getDocument({
    data: new Uint8Array(await file.arrayBuffer()),
    cMapUrl: `${base}/cmaps/`,
    standardFontDataUrl: `${base}/standard_fonts/`,
    // CSP сайту — без eval
    isEvalSupported: false,
  })
  const pdf = await task.promise
  try {
    const pages = []
    for (let i = 1; i <= Math.min(pdf.numPages, MAX_PDF_PAGES); i += 1) {
      const page = await pdf.getPage(i)
      const viewport = pageViewport(page)
      pages.push({ words: pdfPageWords(pdfjs, await page.getTextContent(), viewport), width: viewport.width })
    }
    if (textCharsOf(pages) < MIN_TEXT_CHARS) return { kind: 'scan' }
    return { kind: 'text', parsed: parseInvoiceRows(pdfRows(pages)) }
  } finally {
    task.destroy().catch(() => {})
  }
}
