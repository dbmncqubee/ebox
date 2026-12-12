/**
 * Файли pdf.js для приходу з PDF-накладної (src/lib/invoice-pdf-load.js) — з НАШОГО сервера, не з чужого CDN: CSP сайту пускає
 * лише свої скрипти, а файл накладної нікуди не йде — текст з PDF читає сам браузер.
 * У підписаний dist/ ці файли НЕ кладемо: інтерфейсу вони не потрібні, доки людина не вибрала PDF.
 *
 *   /ocr/pdfjs/<версія>/pdf.min.mjs, pdf.worker.min.mjs — pdf.js («legacy» — і на старіших телефонах)
 *   /ocr/pdfjs/<версія>/cmaps|standard_fonts/<файл>     — кодування й шрифти, з яких pdf.js бере текст
 * Версія в адресі — версія пакета: нова версія = нова адреса, тож файли кешуються назавжди.
 * Ті самі файли віддає й сайт розробки (vite.config.js).
 */
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const modules = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'node_modules')

/** Версія pdf.js (pdfjs-dist) або '' — пакет не встановлено. */
export const PDF_VERSION = (() => {
  try {
    return JSON.parse(readFileSync(path.join(modules, 'pdfjs-dist', 'package.json'), 'utf8')).version
  } catch {
    return ''
  }
})()

// папка → дозволені імена (лише ці розширення, без «..»)
const PDF_DIRS = {
  cmaps: /^[\w.-]+\.bcmap$/,
  standard_fonts: /^[\w.-]+\.(pfb|ttf)$/,
}

/** Шлях після /ocr/ → файл на диску або null (лише перелічені файли pdf.js — ніяких «..» і чужих пакетів). */
export function ocrFile(rest) {
  const [scope, version, folder, name, extra] = String(rest ?? '').split('/')
  if (scope !== 'pdfjs' || !PDF_VERSION || version !== PDF_VERSION || extra !== undefined) return null
  let file = null
  if (name === undefined) file = /^pdf(\.worker)?\.min\.mjs$/.test(folder ?? '') ? path.join(modules, 'pdfjs-dist', 'legacy', 'build', folder) : null
  else if (PDF_DIRS[folder]?.test(name) && !name.includes('..')) file = path.join(modules, 'pdfjs-dist', folder, name)
  return file && existsSync(file) ? file : null
}

/** Тип файлу для відповіді. */
export function ocrType(file) {
  if (file.endsWith('.mjs')) return 'text/javascript; charset=utf-8'
  return 'application/octet-stream'
}
