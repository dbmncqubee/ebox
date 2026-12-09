/**
 * Принтери цього пристрою: для етикеток, для чеків і для документів A4 (накладні, акти, звіти) — свій принтер.
 * Розмір і вигляд етикетки задає шаблон мережі (налаштування мережі → «Друк»).
 * Налаштування зберігаються на пристрої (принтери підключені до комп’ютера, а не до акаунта).
 *
 * Лише програма EBox для комп’ютера (Electron) бачить системні принтери й друкує напряму:
 * вона надає window.ebox.printers.list() і window.ebox.printers.print({ html, silent, deviceName, pageSize })
 * (у main-процесі — webContents.getPrintersAsync() і webContents.print({ silent: true, deviceName });
 * перед print дочекатися did-finish-load і document.fonts.ready — етикетки беруть шрифти з Google Fonts).
 * Принтер вибирають прямо у вікні друку (components/print/print-parts.jsx; вкладку «Принтери» прибрано 2026-12-09) — лише
 * там; у браузері й на телефоні друк — через системне вікно друку, вибору принтера й «Тест друку» немає.
 */

const KEY = 'ebox.printers'

/** Ширина чекової стрічки, мм. */
export const RECEIPT_WIDTHS = [
  { value: '58', label: '58 мм', width: 58 },
  { value: '80', label: '80 мм', width: 80 },
]

/** '' — принтер не обрано: друк на типовий принтер системи. */
export const DEFAULT_PRINTER = ''

// labelOnSave — «Друкувати етикетку» у вікні товару: друк одразу після збереження (запам’ятовується)
const DEFAULTS = {
  labelPrinter: DEFAULT_PRINTER,
  receiptPrinter: DEFAULT_PRINTER,
  docPrinter: DEFAULT_PRINTER,
  receiptWidth: '80',
  labelOnSave: false,
  // друкувати чек одразу після оплати (каса; вимкнено — лише кнопкою «Друкувати»)
  receiptOnSale: false,
}

const listeners = new Set()
let cachedRaw
let cached = DEFAULTS

function readRaw() {
  try {
    return localStorage.getItem(KEY)
  } catch {
    return null
  }
}

export function getPrinterSettings() {
  const raw = readRaw()
  if (raw !== cachedRaw) {
    cachedRaw = raw
    try {
      const data = raw ? JSON.parse(raw) : {}
      cached = {
        labelPrinter: typeof data.labelPrinter === 'string' ? data.labelPrinter : DEFAULTS.labelPrinter,
        receiptPrinter: typeof data.receiptPrinter === 'string' ? data.receiptPrinter : DEFAULTS.receiptPrinter,
        docPrinter: typeof data.docPrinter === 'string' ? data.docPrinter : DEFAULTS.docPrinter,
        receiptWidth: RECEIPT_WIDTHS.some((w) => w.value === data.receiptWidth) ? data.receiptWidth : DEFAULTS.receiptWidth,
        labelOnSave: data.labelOnSave === true,
        receiptOnSale: data.receiptOnSale === true,
      }
    } catch {
      cached = DEFAULTS
    }
  }
  return cached
}

export function savePrinterSettings(patch) {
  const next = { ...getPrinterSettings(), ...patch }
  try {
    localStorage.setItem(KEY, JSON.stringify(next))
  } catch {
    throw new Error('Не вдалося зберегти налаштування. Перевірте налаштування браузера.')
  }
  listeners.forEach((listener) => listener())
}

export function subscribePrinters(listener) {
  listeners.add(listener)
  const onStorage = (event) => {
    if (event.key === null || event.key === KEY) listener()
  }
  window.addEventListener('storage', onStorage)
  return () => {
    listeners.delete(listener)
    window.removeEventListener('storage', onStorage)
  }
}

/**
 * Надрукувати документ A4 (прибуткова накладна, акт, інвентаризація, звіт) — на принтер «Документи (A4)»;
 * не обрано — на типовий принтер системи. Сторінка — рівно A4 (210 × 297 мм), книжкова.
 */
export function printA4(html) {
  return printHtml(html, { printer: getPrinterSettings().docPrinter, width: 210, height: 297 })
}

/** Програма для комп’ютера вміє показати принтери й друкувати без вікна. */
export function canChoosePrinter() {
  return typeof window !== 'undefined' && typeof window.ebox?.printers?.list === 'function'
}

/** Принтери комп’ютера: [{ name, displayName, isDefault }]; у браузері — []. */
export async function listPrinters() {
  if (!canChoosePrinter()) return []
  const list = await window.ebox.printers.list()
  return Array.isArray(list) ? list.filter((p) => p && typeof p.name === 'string') : []
}

/**
 * Надрукувати сторінку.
 * Програма для комп’ютера: напряму, без вікна — на обраний принтер, а якщо його не обрано,
 * на типовий принтер системи. Браузер / телефон: системне вікно друку (прихована сторінка в iframe).
 * @param {string} html  повна сторінка з @page потрібного розміру
 * @param {{ printer?: string, width: number, height?: number, dpi?: number }} page  розмір, мм (height — для
 *   етикетки); dpi — роздільність головки принтера етикеток. Розмір і dpi передаємо ПРИНТЕРУ (а не папір,
 *   вибраний у системі); орієнтація — завжди книжкова: поворот уже в самій сторінці (напрямок друку).
 */
/**
 * Друк етикетки. Програма для Windows (з 0.1.16) друкує її картинкою з роздільністю принтера на папір рівно
 * розміру етикетки (драйвер отримує свій розмір паперу, поля 0, поправку на недруковану смугу) — без зсуву
 * на будь-якому принтері. Інакше (сайт, старіша програма) — звичайним друком сторінки.
 * html(copies) — HTML етикетки з потрібною кількістю копій.
 */
export async function printLabelHtml(html, { printer = '', width, height, dpi, copies = 1 } = {}) {
  if (typeof window.ebox?.printers?.printLabel === 'function') {
    await window.ebox.printers.printLabel({ html: html(1), deviceName: printer || undefined, width, height, dpi, copies })
    return
  }
  await printHtml(html(copies), { printer, width, height, dpi })
}

export async function printHtml(html, { printer = '', width, height, dpi } = {}) {
  if (typeof window.ebox?.printers?.print === 'function') {
    await window.ebox.printers.print({
      html,
      silent: true,
      // порожнє — типовий принтер системи
      deviceName: printer || undefined,
      // мікрони — як у Electron webContents.print
      pageSize: height ? { width: Math.round(width * 1000), height: Math.round(height * 1000) } : undefined,
      dpi: dpi || undefined,
      landscape: false,
    })
    return
  }
  const frame = document.createElement('iframe')
  frame.setAttribute('aria-hidden', 'true')
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden'
  // ізольована рамка (аудит 2026-12-08): скрипти в ній не виконуються — вміст чека з даних мережі; allow-modals — для print()
  frame.setAttribute('sandbox', 'allow-same-origin allow-modals')
  document.body.appendChild(frame)
  const doc = frame.contentWindow.document
  doc.open()
  doc.write(html)
  doc.close()
  const win = frame.contentWindow
  const cleanup = () => setTimeout(() => frame.remove(), 1000)
  win.onafterprint = cleanup
  // спершу стилі й шрифти Google (не довше 4 с — без інтернету друкуємо запасним шрифтом)
  const loaded = new Promise((resolve) =>
    win.document.readyState === 'complete' ? resolve() : win.addEventListener('load', resolve, { once: true })
  ).then(() => win.document.fonts?.ready)
  await Promise.race([loaded, new Promise((resolve) => setTimeout(resolve, 4000))])
  win.focus()
  win.print()
  cleanup()
}

export const escapeHtml = (text) =>
  String(text).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
