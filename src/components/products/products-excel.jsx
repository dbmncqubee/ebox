import { startTransition, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { AlertCircle, ChevronDown, Download, FileDown, FileSpreadsheet, Image as ImageIcon, Loader2, Replace, Search, SkipForward, Upload } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Pill, PillRow } from '@/components/pill'
import { useMediaQuery } from '@/hooks/use-media-query'
import { vatKey } from '@/lib/vat'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { addCurrency, can } from '@/lib/networks'
import { showNotice } from '@/lib/notices'
import { importProducts, setImportedPhotos } from '@/lib/products'
import { ensureGroups } from '@/lib/product-groups'
import { downloadTemplateArchive, exportProductsXlsx, parseProductsFiles, productsTemplate } from '@/lib/products-excel'
import { ImportColumns } from '@/components/products/import-columns'
import { TemplatePreview } from '@/components/template-preview'
import { fetchPhotoByUrl, shrinkToThumb, storePhoto } from '@/lib/photos'
import { photoThreads, prepareProductPhoto } from '@/lib/image'
import { isVatPayerNetwork } from '@/lib/prro'
import { importStock } from '@/lib/stock-docs'
import { plural, PRODUCT_FORMS } from '@/lib/plural'
import { FullscreenView } from '@/components/fullscreen-view'
import { ProductPhotosDialog } from '@/components/products/product-photos-dialog'
import { Segmented } from '@/components/segmented'
import { TABLE_FRAME } from '@/components/table-frame'
import { useVirtualRows, VirtualSpacer } from '@/components/virtual-rows'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { UNITS } from '@/lib/products'
import { cn } from '@/lib/utils'
import { startTask, useBackgroundTasks } from '@/lib/background-tasks'
import { getQueueSnapshot, getSyncSnapshot, subscribeSync } from '@/lib/sync'


/** Фото за посиланням (Blob із сервера) → File для стиснення (lib/image.js перевіряє вид і розмір). */
const urlFile = (blob, url) => new File([blob], url.split(/[?#]/)[0].split('/').pop() || 'photo.jpg', { type: blob.type || 'image/jpeg' })

/**
 * Кнопка «Excel» ліворуч від «Додати товар» (з рамкою, 40px, ⌄): меню
 *   «Вивантажити в Excel» — усі товари мережі з даними цієї точки (кількість, мінімальний залишок);
 *   «Завантажити з Excel» — .xlsx / .xls / .csv / .zip (таблиця + фото) або таблиця разом із фото → вікно перевірки → «Завантажити».
 * Завантаження — з правилом «Додавати товари» або «Змінювати товари»; кількість — лише з
 * «Інвентаризація» і «Проводити документи» (інакше кількість у файлі пропускається).
 */
export function ProductsExcelButton({ excel }) {
  const { busy, canImport, onExport, onTemplate, pickFile } = excel
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="secondary" disabled={busy}>
          {busy ? <Loader2 className="animate-spin" aria-hidden="true" /> : <FileSpreadsheet aria-hidden="true" />}
          Excel
          <ChevronDown aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      {/* меню — за шириною пунктів, без підпису внизу (власник 2026-12-09: «сделай это окно меньше а текст снизу удали») */}
      <DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={onExport}>
          <Download aria-hidden="true" />
          Вивантажити в Excel
        </DropdownMenuItem>
        {canImport && (
          <DropdownMenuItem onSelect={pickFile}>
            <Upload aria-hidden="true" />
            Завантажити з Excel
          </DropdownMenuItem>
        )}
        {canImport && (
          <DropdownMenuItem onSelect={onTemplate}>
            <FileDown aria-hidden="true" />
            Шаблон для заповнення
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/**
 * Усе для Excel на сторінці «Товари» — один екземпляр: кнопка «Excel» (меню) і кнопки порожнього списку
 * («Завантажити з Excel», «Шаблон») користуються тим самим вибором файлу й вікном перевірки.
 * → { busy, canImport, onExport, onTemplate, pickFile, elements } (elements — прихований вибір файлу й вікно; рендерити один раз)
 */
// products — увесь каталог мережі (за ним файл знаходить товари, що вже є); exported — що вивантажувати (товари точки)
export function useProductsExcel({ network, store, products, exported = products, showPurchase }) {
  const inputRef = useRef(null)
  const [busy, setBusy] = useState(false)
  const [preview, setPreview] = useState(null) // { items, errors, total, fileName }
  const [error, setError] = useState('')
  const canImport = can(network, store?.id, 'productsAdd') || can(network, store?.id, 'productsEdit')

  const onExport = async () => {
    setBusy(true)
    try {
      const { count, photos, missing } = await exportProductsXlsx({ network, store, products: exported, showPurchase, vatPayer: isVatPayerNetwork(network) })
      showNotice({
        title: `Вивантажено ${plural(count, PRODUCT_FORMS)}${photos ? ` і ${photos} фото` : ''}`,
        text: [
          photos ? 'Архів .zip (таблиця й папка «Фото») — у «Завантаження» на цьому пристрої.' : 'Файл .xlsx — у «Завантаження» на цьому пристрої.',
          missing > 0 && `Не вдалося взяти ${missing} фото — немає зв’язку з сервером.`,
        ]
          .filter(Boolean)
          .join(' '),
      })
    } catch (err) {
      showNotice({ title: 'Не вдалося вивантажити', text: err?.message || 'Спробуйте ще раз.' })
    } finally {
      setBusy(false)
    }
  }

  // шаблон — спершу на весь екран (як має бути), звідти «Завантажити шаблон» — файл із тими самими стовпцями, що й вивантаження
  const [templateOpen, setTemplateOpen] = useState(false)
  const onTemplate = () => setTemplateOpen(true)

  // таблиця (.xlsx / .xls / .csv), архів .zip (таблиця + фото) або таблиця разом із фото; лише фото — до наявних товарів
  const onFile = (event) => {
    const files = Array.from(event.target.files ?? [])
    event.target.value = '' // той самий файл можна вибрати ще раз
    if (!files.length) return
    lastFiles.current = files
    readFiles(files, null)
  }
  // людина виправила, що в якому стовпці (вікно завантаження, «Стовпці файлу») — той самий файл читаємо ще раз так
  const lastFiles = useRef(null)
  const remap = (columns) => lastFiles.current && readFiles(lastFiles.current, columns)

  const readFiles = async (files, columns) => {
    // підпис — назва таблиці (не першого фото) і скільки фото поруч: «Інструменти.csv · 45 фото»
    const sheet = files.find((file) => !file.type.startsWith('image/')) ?? null
    const pics = files.length - (sheet ? 1 : 0)
    const names = sheet ? (pics ? `${sheet.name} · ${pics} фото` : sheet.name) : files.length === 1 ? files[0].name : `${pics} фото`
    // вікно — одразу (рішення власника 2026-11-27): рядки файлу з’являються в ньому частинами, поки файл читається;
    // закрили вікно до кінця — читання зупиняється
    reading.current?.abort()
    const controller = new AbortController()
    reading.current = controller
    const id = ++fileCounter.current
    setError('')
    // виправили стовпці — вибір стовпців видно й поки файл читається ще раз
    setPreview((prev) => ({ id, loading: true, stage: 'read', items: [], errors: [], total: 0, done: 0, fileName: names, ...(columns ? { columns: prev?.columns, source: prev?.source } : {}) }))
    try {
      const parsed = await parseProductsFiles(
        files,
        { network, products, showPurchase, storeId: store?.id },
        {
          signal: controller.signal,
          columns,
          // переривне оновлення: поки таблиця перемальовується, прокрутка й кнопки відповідають (власник 2026-12-04)
          onProgress: (part) => startTransition(() => setPreview((prev) => (prev?.id === id ? { ...prev, ...part } : prev))),
        }
      )
      startTransition(() => setPreview((prev) => (prev?.id === id ? { ...parsed, id, loading: false, fileName: names } : prev)))
    } catch (err) {
      if (err?.name === 'AbortError') return
      setPreview((prev) => (prev?.id === id ? { id, loading: false, items: [], errors: [], total: 0, fileName: names } : prev))
      setError(err?.message || 'Не вдалося прочитати файл. Збережіть його як .xlsx і спробуйте ще раз.')
    }
  }
  const reading = useRef(null)
  const fileCounter = useRef(0)

  const elements = (
    <>
      <input
        ref={inputRef}
        type="file"
        multiple
        accept=".xlsx,.xls,.csv,.zip,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel,text/csv,application/zip,image/jpeg,image/png,image/webp,image/gif"
        className="sr-only"
        tabIndex={-1}
        aria-hidden="true"
        onChange={onFile}
      />
      <TemplatePreview
        template={productsTemplate({ network, showPurchase, vatPayer: isVatPayerNetwork(network) })}
        what="товар"
        doneText="Заповніть його в Excel і натисніть «Завантажити з Excel»."
        open={templateOpen}
        onOpenChange={setTemplateOpen}
        onArchive={downloadTemplateArchive}
      />
      <ImportDialog
        network={network}
        store={store}
        preview={preview}
        readError={error}
        showPurchase={showPurchase}
        onRemap={remap}
        onOpenChange={(open) => {
          if (open) return
          reading.current?.abort()
          setPreview(null)
        }}
      />
    </>
  )
  return { busy, canImport, onExport, onTemplate, pickFile: () => inputRef.current?.click(), elements }
}

/*
 * Фото з файлу ДО завантаження (архів, вибрані файли, посилання) — у таблиці перевірки мініатюрою, натиснули — на весь екран.
 * Кожне джерело читаємо один раз (кеш на час вікна): файл — локально, посилання — через наш сервер (/api/photos/fetch).
 * Адреси blob: звільняємо, коли вікно закрили.
 */
const sourceUrls = new WeakMap()
const createdUrls = new Set()
function sourceUrl(source) {
  if (!sourceUrls.has(source)) {
    const loading = (async () => {
      const blob = source.url ? await fetchPhotoByUrl(source.url) : await source.load()
      const url = URL.createObjectURL(blob)
      createdUrls.add(url)
      return url
    })().catch(() => '')
    sourceUrls.set(source, loading)
  }
  return sourceUrls.get(source)
}
function releaseSourceUrls() {
  createdUrls.forEach((url) => URL.revokeObjectURL(url))
  createdUrls.clear()
  thumbQueue.length = 0
}

/*
 * Мініатюри таблиці перевірки — маленькі квадрати з фонового потоку (lib/photos shrinkToThumb), по THUMB_AT_ONCE одночасно:
 * раніше кожен рядок показував повне фото з архіву (тисячі великих фото розкодовувались на сторінці — таблиця й вікна
 * гальмували, власник 2026-12-04). Повне фото — лише в перегляді на весь екран (sourceUrl).
 */
const thumbUrls = new WeakMap()
const thumbQueue = []
// мініатюри готують кілька фонових потоків (lib/photos) — 8 одночасно; готові за один кадр з’являються разом, а не по одній
// (власник 2026-12-06: «видно как фотографии подтягиваются рывками»)
const THUMB_AT_ONCE = 8
let thumbsRunning = 0
const thumbReveal = []
function revealThumb(resolve, url) {
  thumbReveal.push(() => resolve(url))
  if (thumbReveal.length > 1) return
  const flush = () => thumbReveal.splice(0).forEach((run) => run())
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(flush)
  else setTimeout(flush, 16)
}
function pumpThumbQueue() {
  while (thumbsRunning < THUMB_AT_ONCE && thumbQueue.length) {
    const job = thumbQueue.shift()
    thumbsRunning++
    job().finally(() => {
      thumbsRunning--
      pumpThumbQueue()
    })
  }
}
function sourceThumbUrl(source) {
  if (!thumbUrls.has(source)) {
    const loading = new Promise((resolve) => {
      thumbQueue.push(async () => {
        try {
          const blob = source.url ? await fetchPhotoByUrl(source.url) : await source.load()
          const small = await shrinkToThumb(blob).catch(() => blob)
          const url = URL.createObjectURL(small)
          createdUrls.add(url)
          revealThumb(resolve, url)
        } catch {
          resolve('')
        }
      })
      pumpThumbQueue()
    })
    thumbUrls.set(source, loading)
  }
  return thumbUrls.get(source)
}

/** Мініатюра 40px першого фото рядка (вантажиться, коли рядок видно) і «+N», якщо фото кілька; натиснули — onOpen. */
function SourceThumb({ sources, name, onOpen }) {
  const ref = useRef(null)
  const [url, setUrl] = useState('')
  const [visible, setVisible] = useState(false)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const observer = new IntersectionObserver(([entry]) => entry.isIntersecting && setVisible(true), { rootMargin: '200px' })
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  useEffect(() => {
    if (!visible) return
    let alive = true
    sourceThumbUrl(sources[0]).then((u) => alive && setUrl(u))
    return () => {
      alive = false
    }
  }, [visible, sources])
  return (
    <button
      ref={ref}
      type="button"
      onClick={onOpen}
      aria-label={`Фото «${name}» (${sources.length})`}
      className="relative mx-auto flex size-10 cursor-pointer shrink-0 items-center justify-center overflow-hidden rounded-[0.75rem] bg-white outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gs-blue"
    >
      {url ? <img src={url} alt="" className="size-full object-cover" /> : <ImageIcon className="size-4 text-muted-foreground" aria-hidden="true" />}
      {sources.length > 1 && (
        <span className="absolute right-0 bottom-0 rounded-tl-md bg-black/70 px-1 text-2xs leading-4 font-medium text-white tabular-nums">
          {sources.length}
        </span>
      )}
    </button>
  )
}

/** Усі фото рядка на весь екран (той самий перегляд, що й у товару): спершу читаємо джерела, потім показуємо. */
function SourcesViewer({ viewing, onClose }) {
  const [photos, setPhotos] = useState(null)
  useEffect(() => {
    if (!viewing) return
    let alive = true
    Promise.all(viewing.sources.map(sourceUrl)).then((urls) => alive && setPhotos(urls.filter(Boolean)))
    return () => {
      alive = false
      setPhotos(null)
    }
  }, [viewing])
  return (
    <ProductPhotosDialog
      product={viewing && photos ? { name: viewing.name, photos, mainPhoto: 0 } : undefined}
      open={Boolean(viewing && photos)}
      onOpenChange={(open) => !open && onClose()}
    />
  )
}

/** Ціна з файлу для таблиці перевірки: «35 ₴», «2,50 USD»; порожньо — «—». */
const priceText = (value, currency) => {
  if (value === undefined || value === null || String(value).trim() === '') return '—'
  return `${String(value).replace('.', ',')} ${!currency || currency === 'UAH' ? '₴' : currency}`
}
const dash = (value) => (value === undefined || value === null || String(value).trim() === '' ? '—' : String(value))

/**
 * «Завантаження з Excel» — на ВЕСЬ екран (FullscreenView, як шаблон; рішення власника 2026-11-19): спершу видно
 * ВЕСЬ файл таблицею, нічого ще не збережено.
 *   підсумок плитками (нових · уже є · з помилками · фото) → якщо є товари, що вже є в мережі (той самий ID, артикул
 *   чи код), — блок «Товари, які вже є» з вибором для всіх «Пропустити / Замінити» → примітки (кількість без прав,
 *   фото не знайдено) → таблиця всіх рядків файлу: рядок Excel · «Що буде» · артикул · код · назва · група · одиниця ·
 *   ціни · кількість · мін. залишок · фото.
 *   «Що буде»: новий — «Додамо» (зелене); уже є — перемикач «Пропустити / Замінити» для цього рядка (під назвою сірим —
 *   який товар уже є); помилка (зокрема повтор артикулу в тому ж файлі) — «Пропустимо» червоним і причина під назвою.
 * За замовчуванням товари, що вже є, ПРОПУСКАЄМО — наявна таблиця товарів не зміниться, поки не вибрали «Замінити».
 * Нижня панель — «Завантажити N» (нові + вибрані на заміну). Після — сповіщення «що сталося і де це».
 */
/**
 * Напис на кнопці під час завантаження («Фото 120 з 1147…») — окремим маленьким сховищем: оновлюється лише кнопка,
 * а не вся таблиця рядків файлу (на тисячах рядків перемальовування таблиці гальмувало завантаження фото).
 */
function createProgress() {
  let value = ''
  const listeners = new Set()
  return {
    get: () => value,
    set: (next) => {
      value = next
      listeners.forEach((l) => l())
    },
    subscribe: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}
function ProgressText({ store, fallback }) {
  return useSyncExternalStore(store.subscribe, store.get) || fallback
}

const EXCEL_TASK = 'excel'
// напис на кнопці вікна, поки йде завантаження (вікно закрили й відкрили знову — той самий)
const importProgress = createProgress()
// окна, яке чекає на результат: закрили — результат лише сповіщенням
let importWatcher = null
/*
 * Товарів за один запис: після кожної частини товари вже видно в «Товари» (рішення власника 2026-12-04: «товар будет появлятся
 * постепенно по мере загрузки»). Було 100 разом із фото частини — 9 000 товарів давали 90 записів і 90 перемальовувань таблиці
 * (кожне ~0,3–0,7 с, програма «лагала»), а товари чекали фото; тепер спершу всі товари частинами по 1000, потім фото
 * (власник 2026-12-06: «почему именно только по 100 товаров… таблица не должна лагать»).
 */
const PRODUCTS_PART = 1000
const PHOTOS_FLUSH_MS = 2000
const PHOTOS_FLUSH_PRODUCTS = 500

/**
 * Завантаження з Excel — фоновим завданням (lib/background-tasks.js), окремо від вікна: закрили вікно чи перейшли на іншу
 * сторінку — триває. Спершу валюти й групи, далі товари частинами по PRODUCTS_PART (без фото), потім фото однією чергою
 * (стиснення у фонових потоках, lib/image.js), дописуються в товари пачками. Наприкінці —
 * кількість одним документом «Інвентаризація» і сповіщення «що сталося і де це».
 */
async function runExcelImport({ network, store, items, skipped, newCurrencies, canStock, onErrors, onDone }) {
  const watcher = { onErrors, onDone }
  importWatcher = watcher
  const task = startTask({ kind: EXCEL_TASK, title: 'Завантаження з Excel', detail: 'Готуємо…' })
  const total = items.length
  let photoTotal = items.reduce((sum, i) => sum + (i.photoSources?.length ?? 0), 0)
  let rowsDone = 0
  let photosDone = 0
  let shownAt = 0
  const show = (force = false) => {
    if (!force && Date.now() - shownAt < 250) return
    shownAt = Date.now()
    const text = `Товари ${rowsDone.toLocaleString('uk')} з ${total.toLocaleString('uk')}${photoTotal ? ` · фото ${photosDone.toLocaleString('uk')} з ${photoTotal.toLocaleString('uk')}` : ''}`
    // поступ — у штуках роботи (рядки + фото); кнопка фонової роботи додає до них відправлення на сервер — одна смуга на все
    task.update({ detail: text, done: rowsDone + photosDone, total: total + photoTotal, progress: (rowsDone + photosDone) / Math.max(total + photoTotal, 1) })
    importProgress.set(`${text}…`)
  }
  const added = []
  const updated = []
  const failed = []
  const photoProblems = []
  let savedPhotos = 0
  try {
    // валюти з файлу, яких немає в мережі (USD, EUR…) — спершу додаємо в «Валюти» з офіційним курсом
    for (const code of newCurrencies) {
      try {
        await addCurrency(network.id, { code, rateMode: 'official' })
      } catch (err) {
        if (err?.code !== 'CURRENCY_TAKEN') throw err
      }
    }
    // групи з файлу («Напої / Пиво»): яких немає — створюємо, у товар — id групи
    const paths = [...new Set(items.map((i) => i.card.groupPath).filter(Boolean))]
    const groupIds = paths.length ? await ensureGroups(network.id, paths) : new Map()
    show(true)
    const withGroup = (i) => {
      if (i.card.groupPath === undefined) return i
      const { groupPath: path, ...card } = i.card
      return { ...i, card: { ...card, groupId: path ? (groupIds.get(path) ?? '') : '' } }
    }
    // 1) товари — частинами по PRODUCTS_PART без фото (фото товару, що вже є, поки лишаються старі): за секунди всі товари вже
    //    в «Товари», а програма між частинами відповідає (кожна частина — один запис, а не 100 рядків — один запис)
    const idOfRow = new Map()
    const groupOfRow = new Map() // рядок → товар з варіантами (lib/variants)
    for (let from = 0; from < items.length; from += PRODUCTS_PART) {
      const part = items.slice(from, from + PRODUCTS_PART).map((i) => {
        const { photoSources: _sources, commonSources: _common, existing: _existing, ...item } = withGroup(i)
        return item
      })
      const result = await importProducts(network.id, store.id, part)
      added.push(...result.added)
      updated.push(...result.updated)
      failed.push(...result.errors)
      for (const r of [...result.added, ...result.updated]) {
        idOfRow.set(r.row, r.product.id)
        if (r.product.variant) groupOfRow.set(r.row, r.product.variant.groupId)
      }
      rowsDone += part.length
      show(true)
      await new Promise((resolve) => setTimeout(resolve, 0))
    }
    // 2) фото збережених товарів: одна черга на весь файл (стиснення у фонових потоках, як при додаванні вручну — 800px WebP,
    //    окремими файлами «ph:…»), потоки не чекають кінця частини; готові фото дописуються в товари пачками — раз на
    //    PHOTOS_FLUSH_MS чи PHOTOS_FLUSH_PRODUCTS товарів, тож таблиця не перемальовується на кожен товар
    const jobs = items.flatMap((item) => (idOfRow.has(item.row) ? (item.photoSources ?? []).map((source, n) => ({ row: item.row, n, source })) : []))
    // загальні фото — раз на товар (стовпець «Загальне фото» однаковий у всіх його варіантів)
    for (const item of items) {
      const key = item.commonSources?.length && groupOfRow.has(item.row) ? `variants:${groupOfRow.get(item.row)}` : null
      if (!key || idOfRow.has(key)) continue
      idOfRow.set(key, key)
      item.commonSources.forEach((source, n) => jobs.push({ row: key, at: item.row, n, source }))
      photoTotal += item.commonSources.length
    }
    const refs = new Map() // рядок → фото
    const left = new Map() // рядок → скільки фото ще готуються
    for (const job of jobs) left.set(job.row, (left.get(job.row) ?? 0) + 1)
    const ready = new Map() // id товару → фото
    let flushedAt = Date.now()
    const flush = () => {
      flushedAt = Date.now()
      if (!ready.size) return
      setImportedPhotos(network.id, store.id, ready)
      savedPhotos += [...ready.values()].reduce((sum, list) => sum + list.length, 0)
      ready.clear()
    }
    let next = 0
    const worker = async () => {
      while (next < jobs.length) {
        const job = jobs[next++]
        try {
          const file = job.source.url ? urlFile(await fetchPhotoByUrl(job.source.url), job.source.url) : await job.source.load()
          const { blob, hash } = await prepareProductPhoto(file)
          const list = refs.get(job.row) ?? []
          list[job.n] = await storePhoto(blob, hash)
          refs.set(job.row, list)
        } catch (err) {
          photoProblems.push(`Рядок ${job.at ?? job.row}: ${err?.message || `не вдалося прочитати фото «${job.source.name}»`}`)
        } finally {
          photosDone++
          left.set(job.row, left.get(job.row) - 1)
          if (left.get(job.row) === 0) {
            const photos = (refs.get(job.row) ?? []).filter(Boolean)
            if (photos.length) ready.set(idOfRow.get(job.row), photos)
            refs.delete(job.row)
          }
          if (ready.size >= PHOTOS_FLUSH_PRODUCTS || Date.now() - flushedAt >= PHOTOS_FLUSH_MS) flush()
          show()
        }
      }
    }
    if (jobs.length) await Promise.all(Array.from({ length: Math.min(photoThreads() * 2, jobs.length) }, worker))
    flush()
    show(true)
    // кількість у цій точці — одна проведена інвентаризація «Імпорт з Excel»
    let doc = null
    if (canStock) {
      const changes = items
        .filter((i) => i.quantity !== undefined && idOfRow.has(i.row))
        .map((i) => ({ productId: idOfRow.get(i.row), quantity: Number(String(i.quantity).replace(',', '.')) }))
      if (changes.length) doc = importStock(network.id, store.id, changes)
    }
    const failedText = failed.map((e) => `Рядок ${e.row}: ${e.message}`)
    const open = importWatcher === watcher && watcher.onDone
    showNotice({
      title: `Excel: додано ${added.length}, замінено ${updated.length}${failed.length ? `, не збережено ${failed.length}` : ''}`,
      text: [
        `Товари — у «Товари» точки «${store.name}».`,
        skipped > 0 && `Пропущено товарів, що вже були: ${skipped}.`,
        savedPhotos > 0 && `Фото: ${savedPhotos}.`,
        photoProblems.length > 0 &&
          `Не завантажилося ${photoProblems.length} фото: ${photoProblems.slice(0, 3).join('; ')}${photoProblems.length > 3 ? '…' : ''}`,
        newCurrencies.length > 0 && `Додано валюти: ${newCurrencies.join(', ')} — у «Валюти».`,
        doc && `Кількість — документом «Інвентаризація» № ${doc.number} в «Облік».`,
        failed.length > 0 && !open && `Не збережено: ${failedText.slice(0, 3).join('; ')}${failed.length > 3 ? '…' : ''}`,
      ]
        .filter(Boolean)
        .join(' '),
    })
    if (open) {
      if (failed.length) watcher.onErrors(failedText.join('\n'))
      else watcher.onDone()
    }
  } catch (err) {
    const message = err?.message || 'Не вдалося завантажити. Спробуйте ще раз.'
    const saved = added.length + updated.length
    if (importWatcher === watcher && watcher.onDone) watcher.onErrors(message)
    showNotice({
      title: 'Завантаження з Excel зупинилось',
      text: `${message}${saved ? ` Уже збережено товарів: ${saved} — вони в «Товари».` : ''}`,
    })
  } finally {
    if (importWatcher === watcher) importWatcher = null
    importProgress.set('')
    // на пристрої все готово — нове завантаження вже можна починати (інший kind), а смуга лишається, доки зміни не підуть на
    // сервер: власник 2026-12-06 — «показывать только общий процесс где все сразу»
    task.update({ kind: `${EXCEL_TASK}-send` })
    await untilSent()
    task.finish()
  }
}

// Доки зміни йдуть на сервер (без тих, що сервер не прийняв); немає зв’язку чи не ввійшли — одразу: черга відправиться пізніше,
// а в кнопці буде «N змін у черзі»
function untilSent() {
  return new Promise((resolve) => {
    let stop = () => {}
    const check = () => {
      const sync = getSyncSnapshot()
      if (sync.online && sync.signedIn && getQueueSnapshot().some((op) => !op.error)) return
      stop()
      resolve()
    }
    const off = subscribeSync(check)
    const timer = setInterval(check, 2000)
    stop = () => {
      off()
      clearInterval(timer)
    }
    check()
  })
}

const BACKGROUND_TEXT = 'Спершу в «Товари» з’являться товари, фото — слідом. Хід — кнопка з колом поруч із синхронізацією; коли все буде готово, прийде сповіщення.'

function ImportDialog({ network, store, preview, readError, showPurchase, onRemap, onOpenChange }) {
  // підсторінка «Стовпці файлу» (макет «Б»)
  const [columnsOpen, setColumnsOpen] = useState(false)
  // іде завантаження з Excel (це чи попереднє вікно) — нове не почати, на кнопці — поступ
  const busy = useBackgroundTasks().some((task) => task.kind === EXCEL_TASK)
  const [error, setError] = useState('')
  // рядок → 'replace' | 'skip' для товарів, що вже є; немає запису — значення за замовчуванням
  const [choices, setChoices] = useState({})
  const [allChoice, setAllChoice] = useState(null)
  const [shownId, setShownId] = useState(preview?.id)
  // { name, sources } — фото рядка на весь екран
  const [viewing, setViewing] = useState(null)
  // які рядки показати: усі / нові / уже є / помилки; пошук у файлі — за Enter
  const [filter, setFilter] = useState('all')
  const [draft, setDraft] = useState('')
  const [query, setQuery] = useState('')
  // телефон — список рядків замість широкої таблиці (власник 2026-12-06: «исправь вот это для мобильных устройств»)
  const phone = useMediaQuery('(max-width: 767px)')
  if (preview?.id !== shownId) {
    // новий файл — вибір з нуля (нові частини того самого файлу вибір не скидають)
    setShownId(preview?.id)
    setChoices({})
    setAllChoice(null)
    setError('')
    setViewing(null)
    setFilter('all')
    setDraft('')
    setQuery('')
  }
  const loading = Boolean(preview?.loading)
  const open = Boolean(preview)
  // вікно закрили — звільняємо прочитані фото; результат фонового завантаження — лише сповіщенням
  useEffect(() => {
    if (open) return
    setColumnsOpen(false)
    releaseSourceUrls()
    if (importWatcher) importWatcher.onDone = null
  }, [open])
  const allItems = preview?.items ?? []
  const errors = preview?.errors ?? []
  const warnings = preview?.warnings ?? []
  const photosOnly = Boolean(preview?.photosOnly)
  // лише фото до наявних товарів — сам вибір «додати фото», тож за замовчуванням «Замінити»
  const fallback = photosOnly ? 'replace' : 'skip'
  // «Пропустити всі / Замінити всі» діє й на рядки, що ще дочитуються
  const choiceOf = (item) => (item.action === 'add' ? 'add' : (choices[item.row] ?? allChoice ?? fallback))
  const existing = allItems.filter((i) => i.action !== 'add')
  const replaced = existing.filter((i) => choiceOf(i) === 'replace')
  const adds = allItems.length - existing.length
  const items = allItems.filter((i) => choiceOf(i) !== 'skip')
  const photoCount = items.reduce((sum, i) => sum + (i.photoSources?.length ?? 0), 0)
  const withQuantity = items.filter((i) => i.quantity !== undefined).length
  const canStock = can(network, store.id, 'inventory') && can(network, store.id, 'stockPost')
  const usedCurrencies = new Set(items.flatMap((i) => [i.card.purchaseCurrency, i.card.saleCurrency]))
  const newCurrencies = (preview?.newCurrencies ?? []).filter((code) => usedCurrencies.has(code))
  const bulk = replaced.length === existing.length ? 'replace' : replaced.length === 0 ? 'skip' : ''
  const setAll = (value) => {
    setAllChoice(value)
    setChoices({})
  }

  const rows = useMemo(
    () => [...allItems.map((item) => ({ item })), ...errors.map((err) => ({ err }))].sort((a, b) => (a.item ?? a.err).row - (b.item ?? b.err).row),
    [allItems, errors]
  )
  const needle = query.trim().toLocaleLowerCase('uk')
  const shown = useMemo(
    () =>
      rows.filter(({ item, err }) => {
        if (filter === 'add' && item?.action !== 'add') return false
        if (filter === 'existing' && (!item || item.action === 'add')) return false
        if (filter === 'error' && !err) return false
        if (!needle) return true
        const card = item ? item.card : err
        return [card.name, card.sku, card.code].some((v) => String(v ?? '').toLocaleLowerCase('uk').includes(needle))
      }),
    [rows, filter, needle]
  )
  // таблиця — віртуальна прокрутка, як на «Товарах»: на сторінці лише видимі рядки (тисячі рядків файлу не гальмують)
  const frame = useRef(null)
  const virtual = useVirtualRows({
    count: shown.length,
    scrollRef: frame,
    keyOf: (i) => (shown[i].item ? `i${shown[i].item.row}` : `e${shown[i].err.row}`),
    estimate: phone ? 104 : 64,
  })
  // стовпці, яких у файлі немає (порожні в усіх рядках), не показуємо
  const any = (pick) => allItems.some((i) => pick(i) !== undefined && pick(i) !== null && String(pick(i)).trim() !== '')
  const cols = {
    group: any((i) => i.card.groupPath),
    purchase: any((i) => i.card.purchasePrice),
    quantity: any((i) => i.quantity),
    minStock: any((i) => i.minStock),
    photos: allItems.some((i) => i.photoSources?.length),
    specs: allItems.some((i) => i.card.specs?.length),
    vat: allItems.some((i) => i.card.vat),
  }
  // № · Товар · Од. · Продаж · Що буде + стовпці, що є у файлі
  const colCount = 5 + [cols.photos, cols.specs, cols.purchase, cols.vat, cols.quantity || cols.minStock].filter(Boolean).length
  const withSpecs = allItems.filter((i) => i.card.specs?.length).length
  const groupCount = new Set(allItems.map((i) => i.card.groupPath).filter(Boolean)).size
  // поки файл читається: «Відкриваємо файл…» → «Читаємо рядки: 1 200 з 6 535…»
  const readingText =
    preview?.stage === 'rows' && preview.total
      ? `Читаємо рядки: ${(preview.done ?? 0).toLocaleString('uk')} з ${preview.total.toLocaleString('uk')}…`
      : 'Відкриваємо файл…'

  // завантаження йде у фоні (рішення власника 2026-12-04): натиснули «Завантажити» — вікно одразу закривається, а про фон каже
  // сповіщення (власник 2026-12-06); товари з’являються в «Товари» частинами, підсумок і рядки з помилками — сповіщенням у кінці
  const apply = () => {
    setError('')
    runExcelImport({
      network,
      store,
      items,
      skipped: existing.length - replaced.length,
      newCurrencies,
      canStock,
      onErrors: (text) => setError(text),
      onDone: () => onOpenChange(false),
    })
    showNotice({ title: 'Завантаження з Excel триває у фоні', text: BACKGROUND_TEXT })
    onOpenChange(false)
  }

  const stats = [
    !photosOnly && { label: 'Нові', value: adds, tone: 'good' },
    { label: photosOnly ? 'Товарів із новими фото' : 'Уже є', value: existing.length },
    !photosOnly && { label: 'З помилками', value: errors.length, tone: 'bad' },
    photoCount > 0 && { label: 'Фото', value: photoCount },
    withSpecs > 0 && { label: phone ? 'Характеристики' : 'З характеристиками', value: withSpecs },
    groupCount > 0 && { label: 'Групи', value: groupCount },
    newCurrencies.length > 0 && { label: 'Нові валюти', value: newCurrencies.join(', ') },
  ].filter(Boolean)
  const counts = { all: rows.length, add: adds, existing: existing.length, error: errors.length }
  const filters = [
    { key: 'all', label: 'Усі' },
    !photosOnly && { key: 'add', label: 'Нові' },
    { key: 'existing', label: 'Уже є' },
    { key: 'error', label: 'Помилки' },
  ].filter((f) => f && (f.key === 'all' || counts[f.key] > 0))

  const choiceControl = (item) => (
    <Segmented
      label={`Рядок ${item.row}: товар уже є`}
      stretch={false}
      options={[
        { value: 'skip', label: 'Пропустити' },
        { value: 'replace', label: 'Замінити' },
      ]}
      value={choiceOf(item)}
      onChange={(value) => setChoices((prev) => ({ ...prev, [item.row]: value }))}
      disabled={busy}
    />
  )
  const statusOf = (item, err) =>
    err ? (
      <span className="font-medium text-destructive">Пропустимо</span>
    ) : item.action === 'add' ? (
      <span className="font-medium text-gs-green-fg">Додамо</span>
    ) : (
      choiceControl(item)
    )
  // ціна продажу; товар уже є і його замінюємо — над новою ціною стара, закреслена
  const oldPrice = (item) =>
    item.existing && choiceOf(item) === 'replace' && String(item.existing.salePrice ?? '') !== String(item.card.salePrice ?? '')
      ? priceText(item.existing.salePrice, item.existing.saleCurrency)
      : ''
  const photoCell = (item) =>
    item?.photoSources?.length ? (
      <SourceThumb sources={item.photoSources} name={item.card.name} onOpen={() => setViewing({ name: item.card.name, sources: item.photoSources })} />
    ) : (
      <span className="mx-auto flex size-10 shrink-0 items-center justify-center rounded-[0.75rem] bg-gs-100 text-muted-foreground">
        <ImageIcon className="size-4" aria-hidden="true" />
      </span>
    )

  return (
    <>
    <FullscreenView
      open={open}
      onOpenChange={(value) => {
        if (!value && busy) {
          showNotice({ title: 'Завантаження з Excel триває у фоні', text: BACKGROUND_TEXT })
        }
        onOpenChange(value)
      }}
      title="Завантаження з Excel"
      caption={[preview?.fileName, !loading && rows.length ? plural(rows.length, ROW_FORMS) : ''].filter(Boolean).join(' · ')}
      bodyClassName="overflow-hidden"
      footer={
        <>
          {items.length > 0 && !readError && (
            <span className="text-[13px] text-muted-foreground max-sm:text-center sm:me-auto">Завантаження йде у фоні — можна працювати далі</span>
          )}
          <Button type="button" variant="secondary" className="max-sm:hidden" onClick={() => onOpenChange(false)}>
            Скасувати
          </Button>
          <Button type="button" className="max-sm:w-full" disabled={busy || loading || items.length === 0 || Boolean(readError)} onClick={apply}>
            {busy || loading ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Upload aria-hidden="true" />}
            {busy ? (
              <ProgressText store={importProgress} fallback="Завантажуємо…" />
            ) : loading ? (
              readingText
            ) : items.length ? (
              `Завантажити ${plural(items.length, PRODUCT_FORMS)}`
            ) : (
              'Нічого завантажувати'
            )}
          </Button>
        </>
      }
    >
      {readError ? (
        <p role="alert" className="flex items-start gap-2 text-sm text-destructive">
          <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          {readError}
        </p>
      ) : columnsOpen && preview?.columns?.length ? (
        // підсторінка «Стовпці файлу» — замість таблиці рядків, шлях угорі веде назад
        <ImportColumns open columns={preview.columns} source={preview.source} showPurchase={showPurchase} disabled={busy || loading} onRemap={onRemap} onOpen={setColumnsOpen} />
      ) : (
        <>
          {/* підсумок — смугою з тонкими розділювачами (як у налаштуваннях), на телефоні — по три в ряд */}
          <dl className="grid shrink-0 grid-cols-3 gap-y-2.5 border-b border-gs-line pb-3 md:flex">
            {stats.map((s) => (
              <div
                key={s.label}
                className="flex min-w-0 flex-col gap-0.5 border-s border-gs-line px-3 max-md:[&:nth-child(3n+1)]:border-s-0 max-md:[&:nth-child(3n+1)]:ps-0 md:flex-1 md:first:border-s-0 md:first:ps-0"
              >
                <dt className="truncate text-xs text-muted-foreground md:text-[13px]">{s.label}</dt>
                <dd
                  className={cn(
                    'text-[17px] font-semibold tabular-nums md:text-xl',
                    s.tone === 'bad' && s.value > 0 && 'text-destructive',
                    s.tone === 'good' && s.value > 0 && 'text-gs-green-fg'
                  )}
                >
                  {typeof s.value === 'number' ? s.value.toLocaleString('uk') : s.value}
                </dd>
              </div>
            ))}
          </dl>

          {/* що куди лягло з файлу — рядок-зведення, відкриває підсторінку «Стовпці файлу» */}
          {preview?.columns?.length > 0 && (
            <ImportColumns columns={preview.columns} source={preview.source} showPurchase={showPurchase} disabled={busy || loading} onRemap={onRemap} onOpen={setColumnsOpen} />
          )}

          {existing.length > 0 && (
            // рядок налаштувань: назва й опис ліворуч, вибір праворуч (на телефоні — під описом)
            <div className="flex shrink-0 items-center gap-3 border-b border-gs-line pb-3 max-md:flex-col max-md:items-stretch">
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="text-sm font-medium">
                  {photosOnly ? 'Фото до товарів, які вже є' : `Товари, які вже є · ${existing.length.toLocaleString('uk')}`}
                </span>
                <span className="text-[13px] text-muted-foreground">
                  Той самий артикул, штрихкод чи ID. «Пропустити» — товар лишиться як є, «Замінити» — запишемо дані з файлу. Можна вибрати й для кожного рядка.
                </span>
              </span>
              <Segmented
                label="Для всіх товарів, які вже є"
                stretch={phone}
                options={[
                  { value: 'skip', label: 'Пропустити всі', icon: SkipForward },
                  { value: 'replace', label: 'Замінити всі', icon: Replace },
                ]}
                value={bulk}
                onChange={setAll}
                disabled={busy}
              />
            </div>
          )}

          {withQuantity > 0 && !canStock && (
            <p className="shrink-0 text-sm text-muted-foreground">Кількість із файлу не зміниться — немає правил «Інвентаризація» і «Проводити документи».</p>
          )}
          {warnings.length > 0 && (
            <ul className="flex max-h-24 shrink-0 flex-col gap-1 overflow-y-auto border-b border-gs-line pb-3 text-[13px] text-muted-foreground" aria-label="Фото, яких не знайшли">
              {warnings.map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ul>
          )}
          {error && (
            <p role="alert" className="shrink-0 text-sm whitespace-pre-line text-destructive">
              {error}
            </p>
          )}

          {(filters.length > 1 || !phone) && (
            <div className="flex shrink-0 items-center gap-3">
              {filters.length > 1 && (
                <PillRow label="Які рядки показати">
                  {filters.map((f) => (
                    <Pill key={f.key} selected={filter === f.key} onClick={() => setFilter(f.key)}>
                      {f.label}
                      <span className="font-normal opacity-70">{counts[f.key].toLocaleString('uk')}</span>
                    </Pill>
                  ))}
                </PillRow>
              )}
              {!phone && (
                <div className="relative ms-auto w-72 shrink-0">
                  <Search className="pointer-events-none absolute top-1/2 left-3 z-10 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
                  <Input
                    type="search"
                    value={draft}
                    onChange={(event) => {
                      setDraft(event.target.value)
                      if (!event.target.value) setQuery('')
                    }}
                    onKeyDown={(event) => {
                      if (event.key !== 'Enter') return
                      event.preventDefault()
                      setQuery(draft)
                    }}
                    placeholder="Пошук у файлі — Enter"
                    aria-label="Пошук у файлі"
                    className="pl-9"
                    autoComplete="off"
                    spellCheck={false}
                  />
                </div>
              )}
            </div>
          )}

          {phone ? (
            // телефон — список рядків на всю ширину вікна: фото, назва й ціна, рядок · артикул · кількість, характеристики, що буде
            <div ref={frame} role="list" aria-label="Усі рядки файлу" className="-mx-3 min-h-0 flex-1 overflow-y-auto overscroll-contain">
              <div style={{ height: virtual.top }} />
              {virtual.rows.map(({ index, key }) => {
                const { item, err } = shown[index]
                const card = item ? item.card : err
                const skip = item && choiceOf(item) === 'skip'
                const old = item ? oldPrice(item) : ''
                const sub = [`Рядок ${item?.row ?? err.row}`, card.sku && `Арт. ${card.sku}`, item?.quantity !== undefined && `${item.quantity} ${UNITS[card.unit]?.short ?? ''}`.trim()]
                  .filter(Boolean)
                  .join(' · ')
                return (
                  <div key={key} ref={virtual.virtualizer.measureElement} data-index={index} role="listitem" className="flex gap-3 px-3 py-2.5">
                    {photoCell(item)}
                    <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <div className="flex items-baseline gap-2">
                        <span className={cn('min-w-0 flex-1 truncate font-medium', (skip || err) && 'text-muted-foreground')}>{dash(card.name)}</span>
                        {item && (
                          <span className="shrink-0 font-semibold tabular-nums">
                            {old && <span className="me-1 text-xs font-normal text-gs-700 line-through">{old}</span>}
                            {priceText(card.salePrice, card.saleCurrency)}
                          </span>
                        )}
                      </div>
                      <span className="truncate text-xs text-muted-foreground">{sub}</span>
                      {item?.card.specs?.length > 0 && <span className="truncate text-xs text-muted-foreground">{specsLine(item.card.specs)}</span>}
                      {item?.existing && <span className="truncate text-xs text-muted-foreground">Уже є: {item.existing.name}</span>}
                      {err && <span className="text-xs text-destructive">{err.message}</span>}
                      <div className={cn('flex items-center justify-between gap-3', item?.existing ? 'mt-1 min-h-10' : 'mt-0.5 text-sm')}>
                        {statusOf(item, err)}
                        {card.groupPath && <span className="min-w-0 truncate text-xs text-muted-foreground">{card.groupPath}</span>}
                      </div>
                    </div>
                  </div>
                )
              })}
              <div style={{ height: virtual.bottom }} />
              {loading && (
                <p className="flex items-center justify-center gap-2 py-4 text-sm text-muted-foreground">
                  <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                  {readingText}
                </p>
              )}
              {!loading && !shown.length && <p className="py-6 text-center text-sm text-muted-foreground">Немає рядків</p>}
            </div>
          ) : (
            <div ref={frame} className={cn(TABLE_FRAME, 'min-h-0 flex-1')}>
              <Table aria-label="Усі рядки файлу" aria-rowcount={shown.length + 1}>
                <TableHeader>
                  <TableRow>
                    <TableHead>№</TableHead>
                    {cols.photos && <TableHead>Фото</TableHead>}
                    <TableHead data-align="start">Товар</TableHead>
                    {cols.specs && <TableHead>Характеристики</TableHead>}
                    <TableHead>Од.</TableHead>
                    {cols.purchase && <TableHead>Закупівля</TableHead>}
                    <TableHead>Продаж</TableHead>
                    {cols.vat && <TableHead>ПДВ</TableHead>}
                    {(cols.quantity || cols.minStock) && <TableHead>{cols.quantity && cols.minStock ? 'Кількість / мін.' : cols.quantity ? 'Кількість' : 'Мін. залишок'}</TableHead>}
                    <TableHead>Що буде</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  <VirtualSpacer height={virtual.top} colSpan={colCount} />
                  {virtual.rows.map(({ index, key }) => {
                    const { item, err } = shown[index]
                    const measure = { ref: virtual.virtualizer.measureElement, 'data-index': index }
                    const card = item ? item.card : err
                    const skip = item && choiceOf(item) === 'skip'
                    const muted = skip || Boolean(err)
                    const old = item ? oldPrice(item) : ''
                    const sub = [card.sku && `Арт. ${card.sku}`, card.code, card.groupPath].filter(Boolean).join(' · ')
                    const empty = <span className="text-gs-700">—</span>
                    return (
                      <TableRow key={key} {...measure} className={cn(muted && '[&_td]:text-muted-foreground')}>
                        <TableCell className="text-gs-700 tabular-nums">{item?.row ?? err.row}</TableCell>
                        {cols.photos && <TableCell>{photoCell(item)}</TableCell>}
                        <TableCell data-align="start" className="min-w-64 whitespace-normal">
                          <span className={cn('font-medium', muted ? 'text-muted-foreground' : 'text-foreground')}>{dash(card.name)}</span>
                          {sub && <span className="mt-0.5 block text-xs text-muted-foreground">{sub}</span>}
                          {item?.existing && <span className="block text-xs text-muted-foreground">Уже є: {item.existing.name}</span>}
                          {err && <span className="block text-xs text-destructive">{err.message}</span>}
                        </TableCell>
                        {cols.specs && <TableCell>{item?.card.specs?.length ? <SpecChips specs={item.card.specs} /> : empty}</TableCell>}
                        <TableCell>{item ? (UNITS[card.unit]?.short ?? '—') : empty}</TableCell>
                        {cols.purchase && <TableCell className="tabular-nums">{item ? priceText(card.purchasePrice, card.purchaseCurrency) : empty}</TableCell>}
                        <TableCell className="tabular-nums">
                          {item ? (
                            <>
                              {old && <span className="block text-xs text-gs-700 line-through">{old}</span>}
                              {priceText(card.salePrice, card.saleCurrency)}
                            </>
                          ) : (
                            empty
                          )}
                        </TableCell>
                        {cols.vat && <TableCell className="tabular-nums">{item?.card.vat ? vatText(item.card.vat) : empty}</TableCell>}
                        {(cols.quantity || cols.minStock) && (
                          <TableCell className="tabular-nums">
                            {item ? (
                              <>
                                {cols.quantity && dash(item.quantity)}
                                {cols.quantity && cols.minStock && <span className="text-gs-700"> / </span>}
                                {cols.minStock && <span className={cn(cols.quantity && 'text-muted-foreground')}>{dash(item.minStock)}</span>}
                              </>
                            ) : (
                              empty
                            )}
                          </TableCell>
                        )}
                        <TableCell>{statusOf(item, err)}</TableCell>
                      </TableRow>
                    )
                  })}
                  <VirtualSpacer height={virtual.bottom} colSpan={colCount} />
                  {loading && (
                    <TableRow className="hover:bg-transparent">
                      <TableCell colSpan={colCount} className="py-4 text-center text-sm text-muted-foreground">
                        <span className="inline-flex items-center gap-2">
                          <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                          {readingText}
                        </span>
                      </TableCell>
                    </TableRow>
                  )}
                  {!loading && !shown.length && (
                    <TableRow className="hover:bg-transparent">
                      <TableCell colSpan={colCount} className="py-6 text-sm text-muted-foreground">
                        Немає рядків
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </div>
          )}
        </>
      )}
    </FullscreenView>
    {/* перегляд фото — поруч, а не всередині вікна перевірки: Esc і × закривають лише його */}
    <SourcesViewer viewing={viewing} onClose={() => setViewing(null)} />
    </>
  )
}

const ROW_FORMS = ['рядок', 'рядки', 'рядків']
const vatText = (vat) => (vatKey(vat) === 'free' ? 'Без ПДВ' : `${vatKey(vat)}%`)
const specText = (s) => `${s.group ? `${s.group} / ` : ''}${s.name}: ${s.value}`
const specsLine = (specs) => specs.map(specText).join(' · ')

/** Характеристики рядка: перші дві плашками «Назва: значення», решта — «+N» (усі — у підказці). */
function SpecChips({ specs }) {
  return (
    <span className="inline-flex gap-1" title={specs.map(specText).join('\n')}>
      {specs.slice(0, 2).map((s) => (
        <span key={`${s.group ?? ''}/${s.name}`} className="inline-flex h-6 max-w-44 items-center gap-1 rounded-full bg-gs-100 px-2.5 text-xs">
          <span className="shrink-0 text-muted-foreground">{s.name}:</span>
          <span className="truncate">{s.value}</span>
        </span>
      ))}
      {specs.length > 2 && <span className="inline-flex h-6 items-center rounded-full bg-gs-100 px-2.5 text-xs text-muted-foreground">+{specs.length - 2}</span>}
    </span>
  )
}
