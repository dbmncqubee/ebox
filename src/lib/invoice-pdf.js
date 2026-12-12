/**
 * PDF-накладна → ті самі «слова з координатами», що дає розпізнавач фото (lib/invoice-read), і далі той самий розбір
 * таблиці (lib/invoice-parse parseOcrPages). Спільне для браузера (lib/invoice-pdf-load.js) і перевірки
 * (scripts/invoice-selftest.mjs); сам pdf.js дає той, хто викликає.
 *
 * PDF з текстом (вивантажений з програми постачальника) читаємо без розпізнавання — точно й миттєво;
 * PDF-скан (лише картинка) — сторінки малюємо картинками й розпізнаємо, як фото.
 */
import { OCR_WIDTH } from '@/lib/invoice-image'

/** Сторінка PDF у масштабі, де ширина = OCR_WIDTH (ті самі пороги розбору, що й для фото). */
export function pageViewport(page, width = OCR_WIDTH) {
  const base = page.getViewport({ scale: 1 })
  return page.getViewport({ scale: width / base.width })
}

/**
 * Текст сторінки → слова [{ text, conf, x0, y0, x1, y1 }] у пікселях viewport. Шматок тексту pdf.js («Свічка запалювання
 * NGK») ділимо на слова пропорційно кількості літер — для розбору стовпців цього досить.
 */
export function pdfPageWords(pdfjs, textContent, viewport) {
  const words = []
  for (const item of textContent.items ?? []) {
    const str = String(item.str ?? '')
    if (!str.trim()) continue
    const tx = pdfjs.Util.transform(viewport.transform, item.transform)
    const size = Math.hypot(tx[2], tx[3]) || 1
    const x = tx[4]
    const baseline = tx[5]
    const width = Math.max((item.width ?? 0) * viewport.scale, size * 0.5 * str.length)
    const top = baseline - size * 0.8
    const bottom = baseline + size * 0.2
    for (const m of str.matchAll(/\S+/g)) {
      words.push({
        text: m[0],
        conf: 99,
        x0: x + (width * m.index) / str.length,
        x1: x + (width * (m.index + m[0].length)) / str.length,
        y0: top,
        y1: bottom,
      })
    }
  }
  return words
}

/** Скільки букв і цифр у тексті сторінок — менше за поріг: це скан, читаємо картинкою. */
export const textCharsOf = (pages) => pages.reduce((n, p) => n + p.words.reduce((m, w) => m + w.text.replace(/[^\p{L}\p{N}]/gu, '').length, 0), 0)
export const MIN_TEXT_CHARS = 40
