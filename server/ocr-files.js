/**
 * Файли розпізнавання тексту на фото (прихід з фото накладної, src/lib/invoice-ocr.js) — з НАШОГО сервера, не з чужого
 * CDN: CSP сайту пускає лише свої скрипти, а фото накладної нікуди не йде — розпізнає сам телефон (tesseract.js у WebAssembly).
 * У підписаний dist/ ці файли НЕ кладемо: програма для Windows завантажує весь інтерфейс, а ~20 МБ розпізнавача їй не потрібні.
 *
 *   /ocr/<версія>/worker.min.js            — фоновий потік tesseract.js
 *   /ocr/<версія>/core/tesseract-core*.js  — сам розпізнавач (WebAssembly; tesseract.js сам вибирає збірку під телефон)
 *   /ocr/<версія>/lang/ukr|eng.traineddata.gz — мови (LSTM «best_int», ~2–3 МБ кожна; браузер кешує їх у себе)
 *   /ocr/pdfjs/<версія>/pdf.min.mjs, pdf.worker.min.mjs — читання PDF-накладних (pdf.js, «legacy» — і на старіших телефонах)
 *   /ocr/pdfjs/<версія>/cmaps|standard_fonts|wasm|iccs/<файл> — шрифти, кодування й декодери картинок для pdf.js
 * Версія в адресі — версія пакета: нова версія = нова адреса, тож файли кешуються назавжди.
 * Ті самі файли віддає й сайт розробки (vite.config.js).
 */
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const modules = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'node_modules')

/** Версія tesseract.js (частина адреси) або '' — пакет не встановлено. */
export const OCR_VERSION = (() => {
  try {
    return JSON.parse(readFileSync(path.join(modules, 'tesseract.js', 'package.json'), 'utf8')).version
  } catch {
    return ''
  }
})()

/** Версія pdf.js (pdfjs-dist) або ''. */
export const PDF_VERSION = (() => {
  try {
    return JSON.parse(readFileSync(path.join(modules, 'pdfjs-dist', 'package.json'), 'utf8')).version
  } catch {
    return ''
  }
})()

// файли pdf.js: папка → дозволені імена (лише ці розширення, без «..»)
const PDF_DIRS = {
  cmaps: /^[\w.-]+\.bcmap$/,
  standard_fonts: /^[\w.-]+\.(pfb|ttf)$/,
  wasm: /^[\w.-]+\.(wasm|js)$/,
  iccs: /^[\w.-]+\.icc$/,
}

function pdfFile(parts) {
  if (!PDF_VERSION || parts[1] !== PDF_VERSION) return null
  const [, , folder, name, extra] = parts
  if (extra !== undefined) return null
  if (name === undefined) return /^pdf(\.worker)?\.min\.mjs$/.test(folder ?? '') ? path.join(modules, 'pdfjs-dist', 'legacy', 'build', folder) : null
  if (!PDF_DIRS[folder]?.test(name) || name.includes('..')) return null
  return path.join(modules, 'pdfjs-dist', folder, name)
}

const LANGS = new Set(['ukr', 'eng'])
const CORE = /^tesseract-core[a-z-]*\.(wasm\.js|wasm|js)$/

/** Шлях після /ocr/ → файл на диску або null (лише перелічені файли — ніяких «..» і чужих пакетів). */
export function ocrFile(rest) {
  const parts = String(rest ?? '').split('/')
  if (parts[0] === 'pdfjs') {
    const file = pdfFile(parts)
    return file && existsSync(file) ? file : null
  }
  if (parts.length < 2 || parts[0] !== OCR_VERSION || !OCR_VERSION) return null
  const [, folder, name, extra] = parts
  let file = null
  if (folder === 'worker.min.js' && name === undefined) file = path.join(modules, 'tesseract.js', 'dist', 'worker.min.js')
  else if (folder === 'core' && CORE.test(name ?? '') && extra === undefined) file = path.join(modules, 'tesseract.js-core', name)
  else if (folder === 'lang' && extra === undefined) {
    const lang = /^([a-z]{3})\.traineddata\.gz$/.exec(name ?? '')?.[1]
    if (lang && LANGS.has(lang)) file = path.join(modules, '@tesseract.js-data', lang, '4.0.0_best_int', `${lang}.traineddata.gz`)
  }
  return file && existsSync(file) ? file : null
}

/** Тип файлу: .gz мов віддаємо як є (tesseract.js розпаковує сам) — без Content-Encoding. */
export function ocrType(file) {
  if (file.endsWith('.wasm')) return 'application/wasm'
  if (file.endsWith('.js') || file.endsWith('.mjs')) return 'text/javascript; charset=utf-8'
  return 'application/octet-stream'
}
