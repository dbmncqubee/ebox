/**
 * Читання фото накладної від початку до кінця — однаково в телефоні (lib/invoice-ocr.js) і в перевірці
 * (scripts/invoice-ocr-run.mjs): підготовка сторінки (lib/invoice-image) → розпізнавання всієї сторінки (розріджений
 * текст: таблиця — це окремі клітинки) → друге читання вузького стовпця «Кількість» (одинокі цифри) → розбір таблиці
 * (lib/invoice-parse). Сам розпізнавач дає той, хто викликає:
 *   recognize(page, { psm, rect }) → [{ text, conf, x0, y0, x1, y1 }]; page — { width, height, bin } з prepareInvoicePage
 *   (bin — чорно-біле без ліній таблиці), rect — частина сторінки ({ left, top, width, height }) або нічого.
 */
import { prepareInvoicePage } from '@/lib/invoice-image'
import { parseOcrPages, secondPassRects } from '@/lib/invoice-parse'

/**
 * grays — сторінки сірим ({ width, height, data }). onPage(i, prepared) — сторінку підготовлено (вирівняний сірий — для
 * вирізок рядків); onProgress({ page, pages, rows }). → { header, lines, found, pages: [{ width, height, angle }] }.
 */
export async function readInvoicePages(grays, { recognize, onPage, onProgress, signal } = {}) {
  const pages = []
  const info = []
  let rows = 0
  for (let i = 0; i < grays.length; i += 1) {
    if (signal?.aborted) throw Object.assign(new Error('Скасовано'), { name: 'AbortError' })
    onProgress?.({ page: i + 1, pages: grays.length, rows })
    const prepared = prepareInvoicePage(grays[i])
    const page = { width: prepared.gray.width, height: prepared.gray.height, bin: prepared.bin }
    await onPage?.(i, prepared)
    const words = await recognize(page, { psm: '11' })
    const parsed = { words, width: page.width, height: page.height, extra: [] }
    for (const { key, rect } of secondPassRects(parsed)) {
      if (signal?.aborted) throw Object.assign(new Error('Скасовано'), { name: 'AbortError' })
      parsed.extra.push({ key, words: await recognize(page, { psm: '6', rect }) })
    }
    pages.push(parsed)
    info.push({ width: page.width, height: page.height, angle: prepared.angle })
    rows = parseOcrPages(pages).lines.length
    onProgress?.({ page: i + 1, pages: grays.length, rows, done: true })
  }
  return { ...parseOcrPages(pages), pages: info }
}

/** Слова з відповіді tesseract.js (blocks → paragraphs → lines → words) — плоским списком. */
export function wordsOfBlocks(blocks) {
  const out = []
  for (const b of blocks ?? []) {
    for (const p of b.paragraphs ?? []) {
      for (const l of p.lines ?? []) {
        for (const w of l.words ?? []) out.push({ text: w.text, conf: w.confidence, x0: w.bbox.x0, y0: w.bbox.y0, x1: w.bbox.x1, y1: w.bbox.y1 })
      }
    }
  }
  return out
}
