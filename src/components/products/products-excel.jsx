import { startTransition, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { AlertCircle, ChevronDown, CopyCheck, Download, FileDown, FileSpreadsheet, Image as ImageIcon, Loader2, Replace, SkipForward, Upload } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { addCurrency, can } from '@/lib/networks'
import { showNotice } from '@/lib/notices'
import { importProducts, setImportedPhotos } from '@/lib/products'
import { ensureGroups } from '@/lib/product-groups'
import { exportProductsXlsx, parseProductsFiles, productsTemplate } from '@/lib/products-excel'
import { TemplatePreview } from '@/components/template-preview'
import { fetchPhotoByUrl, shrinkToThumb, storePhoto } from '@/lib/photos'
import { photoThreads, prepareProductPhoto } from '@/lib/image'
import { isVatPayerNetwork } from '@/lib/prro'
import { importStock } from '@/lib/stock-docs'
import { plural, PRODUCT_FORMS } from '@/lib/plural'
import { IconBox } from '@/components/list-box'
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
      <DropdownMenuContent align="end" className="min-w-56">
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
        {canImport && (
          <>
            <DropdownMenuSeparator />
            {/* переїзд (рішення власника 2026-11-30): стовпці інших програм впізнаються самі */}
            <DropdownMenuLabel className="h-auto py-1 whitespace-normal">Підходять і файли з Poster, Checkbox, Prom, Horoshop, 1С — стовпці впізнаємо самі</DropdownMenuLabel>
          </>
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
export function useProductsExcel({ network, store, products, showPurchase }) {
  const inputRef = useRef(null)
  const [busy, setBusy] = useState(false)
  const [preview, setPreview] = useState(null) // { items, errors, total, fileName }
  const [error, setError] = useState('')
  const canImport = can(network, store?.id, 'productsAdd') || can(network, store?.id, 'productsEdit')

  const onExport = async () => {
    setBusy(true)
    try {
      const { count, photos, missing } = await exportProductsXlsx({ network, store, products, showPurchase, vatPayer: isVatPayerNetwork(network) })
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
  const onFile = async (event) => {
    const files = Array.from(event.target.files ?? [])
    event.target.value = '' // той самий файл можна вибрати ще раз
    if (!files.length) return
    const names = files.length === 1 ? files[0].name : `${files[0].name} і ще ${files.length - 1}`
    // вікно — одразу (рішення власника 2026-11-27): рядки файлу з’являються в ньому частинами, поки файл читається;
    // закрили вікно до кінця — читання зупиняється
    reading.current?.abort()
    const controller = new AbortController()
    reading.current = controller
    const id = ++fileCounter.current
    setError('')
    setPreview({ id, loading: true, stage: 'read', items: [], errors: [], total: 0, done: 0, fileName: names })
    try {
      const parsed = await parseProductsFiles(
        files,
        { network, products, showPurchase },
        {
          signal: controller.signal,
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
      />
      <ImportDialog
        network={network}
        store={store}
        preview={preview}
        readError={error}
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
      className="relative mx-auto flex size-10 cursor-pointer shrink-0 items-center justify-center overflow-hidden rounded-md bg-white outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gs-blue"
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
  const photoTotal = items.reduce((sum, i) => sum + (i.photoSources?.length ?? 0), 0)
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
    for (let from = 0; from < items.length; from += PRODUCTS_PART) {
      const part = items.slice(from, from + PRODUCTS_PART).map((i) => {
        const { photoSources: _sources, existing: _existing, ...item } = withGroup(i)
        return item
      })
      const result = await importProducts(network.id, store.id, part)
      added.push(...result.added)
      updated.push(...result.updated)
      failed.push(...result.errors)
      for (const r of [...result.added, ...result.updated]) idOfRow.set(r.row, r.product.id)
      rowsDone += part.length
      show(true)
      await new Promise((resolve) => setTimeout(resolve, 0))
    }
    // 2) фото збережених товарів: одна черга на весь файл (стиснення у фонових потоках, як при додаванні вручну — 800px WebP,
    //    окремими файлами «ph:…»), потоки не чекають кінця частини; готові фото дописуються в товари пачками — раз на
    //    PHOTOS_FLUSH_MS чи PHOTOS_FLUSH_PRODUCTS товарів, тож таблиця не перемальовується на кожен товар
    const jobs = items.flatMap((item) => (idOfRow.has(item.row) ? (item.photoSources ?? []).map((source, n) => ({ row: item.row, n, source })) : []))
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
          photoProblems.push(`Рядок ${job.row}: ${err?.message || `не вдалося прочитати фото «${job.source.name}»`}`)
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

function ImportDialog({ network, store, preview, readError, onOpenChange }) {
  // іде завантаження з Excel (це чи попереднє вікно) — нове не почати, на кнопці — поступ
  const busy = useBackgroundTasks().some((task) => task.kind === EXCEL_TASK)
  const [error, setError] = useState('')
  // рядок → 'replace' | 'skip' для товарів, що вже є; немає запису — значення за замовчуванням
  const [choices, setChoices] = useState({})
  const [allChoice, setAllChoice] = useState(null)
  const [shownId, setShownId] = useState(preview?.id)
  // { name, sources } — фото рядка на весь екран
  const [viewing, setViewing] = useState(null)
  if (preview?.id !== shownId) {
    // новий файл — вибір з нуля (нові частини того самого файлу вибір не скидають)
    setShownId(preview?.id)
    setChoices({})
    setAllChoice(null)
    setError('')
    setViewing(null)
  }
  const loading = Boolean(preview?.loading)
  const open = Boolean(preview)
  // вікно закрили — звільняємо прочитані фото; результат фонового завантаження — лише сповіщенням
  useEffect(() => {
    if (open) return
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
  // таблиця — віртуальна прокрутка, як на «Товарах»: на сторінці лише видимі рядки (тисячі рядків файлу не гальмують)
  const frame = useRef(null)
  const virtual = useVirtualRows({ count: rows.length, scrollRef: frame, keyOf: (i) => (rows[i].item ? `i${rows[i].item.row}` : `e${rows[i].err.row}`), estimate: 72 })
  // стовпці, яких у файлі немає (порожні в усіх рядках), не показуємо
  const any = (pick) => allItems.some((i) => pick(i) !== undefined && pick(i) !== null && String(pick(i)).trim() !== '')
  const cols = {
    group: any((i) => i.card.groupPath),
    purchase: any((i) => i.card.purchasePrice),
    quantity: any((i) => i.quantity),
    minStock: any((i) => i.minStock),
    photos: allItems.some((i) => i.photoSources?.length),
  }
  const colCount = 7 + [cols.photos, cols.group, cols.purchase, cols.quantity, cols.minStock].filter(Boolean).length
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

  const Stat = ({ label, value, tone }) => (
    <div className="surface flex min-w-32 flex-col gap-1 rounded-xl p-3">
      <span className="text-xs text-muted-foreground">{label}</span>
      <span className={cn('text-base font-semibold tabular-nums', tone === 'bad' && value > 0 && 'text-destructive', tone === 'good' && value > 0 && 'text-gs-green-fg')}>{value}</span>
    </div>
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
      caption={preview?.fileName}
      bodyClassName="overflow-hidden"
      footer={
        <Button type="button" className="max-sm:flex-1" disabled={busy || loading || items.length === 0 || Boolean(readError)} onClick={apply}>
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
      }
    >
      {readError ? (
        <p role="alert" className="flex items-start gap-2 text-sm text-destructive">
          <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          {readError}
        </p>
      ) : (
        <>
          <div className="flex shrink-0 flex-wrap gap-3">
            {!photosOnly && <Stat label="Нові товари" value={adds} tone="good" />}
            <Stat label={photosOnly ? 'Товарів із новими фото' : 'Уже є в товарах'} value={existing.length} />
            {!photosOnly && <Stat label="З помилками — пропустимо" value={errors.length} tone="bad" />}
            {photoCount > 0 && <Stat label="Фото" value={photoCount} />}
            {newCurrencies.length > 0 && <Stat label="Нові валюти" value={newCurrencies.join(', ')} />}
          </div>

          {existing.length > 0 && (
            <div className="surface flex shrink-0 flex-wrap items-center gap-3 rounded-xl p-3">
              <IconBox icon={CopyCheck} tone="warning" />
              <span className="flex min-w-0 flex-1 flex-col gap-1">
                <span className="text-sm font-medium">
                  {photosOnly ? 'Фото до товарів, які вже є' : `Уже є в товарах: ${existing.length} (той самий артикул, код чи ID)`}
                </span>
                <span className="text-xs text-muted-foreground">
                  «Пропустити» — товар лишиться як є. «Замінити» — дані з файлу запишуться в нього. Можна вибрати для кожного рядка в таблиці.
                </span>
              </span>
              <Segmented
                label="Для всіх товарів, які вже є"
                stretch={false}
                className="max-sm:w-full"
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
            <ul className="flex max-h-24 shrink-0 flex-col gap-3 overflow-y-auto surface rounded-xl p-2 text-sm text-muted-foreground" aria-label="Фото, яких не знайшли">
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

          <div ref={frame} className={cn(TABLE_FRAME, 'min-h-0 flex-1')}>
            <Table aria-label="Усі рядки файлу" aria-rowcount={rows.length + 1}>
              <TableHeader>
                <TableRow>
                  <TableHead>Рядок</TableHead>
                  <TableHead>Що буде</TableHead>
                  {cols.photos && <TableHead>Фото</TableHead>}
                  <TableHead>Артикул</TableHead>
                  <TableHead>Штрихкод</TableHead>
                  <TableHead>Назва</TableHead>
                  {cols.group && <TableHead>Група</TableHead>}
                  <TableHead>Од.</TableHead>
                  {cols.purchase && <TableHead>Закупівля</TableHead>}
                  <TableHead>Продаж</TableHead>
                  {cols.quantity && <TableHead>Кількість</TableHead>}
                  {cols.minStock && <TableHead>Мін. залишок</TableHead>}
                </TableRow>
              </TableHeader>
              <TableBody>
                <VirtualSpacer height={virtual.top} colSpan={colCount} />
                {virtual.rows.map(({ index, key }) => {
                  const { item, err } = rows[index]
                  const measure = { ref: virtual.virtualizer.measureElement, 'data-index': index }
                  if (err) {
                    return (
                      <TableRow key={key} {...measure} className="text-muted-foreground">
                        <TableCell className="tabular-nums">{err.row}</TableCell>
                        <TableCell className="font-medium text-destructive">Пропустимо</TableCell>
                        {cols.photos && <TableCell>—</TableCell>}
                        <TableCell className="font-mono">{dash(err.sku)}</TableCell>
                        <TableCell className="font-mono">{dash(err.code)}</TableCell>
                        <TableCell className="min-w-56 whitespace-normal">
                          <span className="flex flex-col gap-1">
                            <span>{dash(err.name)}</span>
                            <span className="text-xs text-destructive">{err.message}</span>
                          </span>
                        </TableCell>
                        {cols.group && <TableCell>—</TableCell>}
                        <TableCell>—</TableCell>
                        {cols.purchase && <TableCell>—</TableCell>}
                        <TableCell>—</TableCell>
                        {cols.quantity && <TableCell>—</TableCell>}
                        {cols.minStock && <TableCell>—</TableCell>}
                      </TableRow>
                    )
                  }
                  const choice = choiceOf(item)
                  const skip = choice === 'skip'
                  return (
                    <TableRow key={key} {...measure} className={cn(skip && 'text-muted-foreground')}>
                      <TableCell className="tabular-nums">{item.row}</TableCell>
                      <TableCell>
                        {item.action === 'add' ? (
                          <span className="font-medium text-gs-green-fg">Додамо</span>
                        ) : (
                          <Segmented
                            label={`Рядок ${item.row}: товар уже є`}
                            stretch={false}
                            options={[
                              { value: 'skip', label: 'Пропустити' },
                              { value: 'replace', label: 'Замінити' },
                            ]}
                            value={choice}
                            onChange={(value) => setChoices((prev) => ({ ...prev, [item.row]: value }))}
                            disabled={busy}
                          />
                        )}
                      </TableCell>
                      {cols.photos && (
                        <TableCell>
                          {item.photoSources?.length ? (
                            <SourceThumb sources={item.photoSources} name={item.card.name} onOpen={() => setViewing({ name: item.card.name, sources: item.photoSources })} />
                          ) : (
                            '—'
                          )}
                        </TableCell>
                      )}
                      <TableCell className="font-mono">{dash(item.card.sku)}</TableCell>
                      <TableCell className="font-mono">{dash(item.card.code)}</TableCell>
                      <TableCell className="min-w-56 whitespace-normal">
                        <span className="flex flex-col gap-1">
                          <span className={cn(!skip && 'font-medium text-foreground')}>{item.card.name}</span>
                          {item.existing && (
                            <span className="text-xs text-muted-foreground">
                              Уже є: {item.existing.name} · {priceText(item.existing.salePrice, item.existing.saleCurrency)}
                            </span>
                          )}
                        </span>
                      </TableCell>
                      {cols.group && <TableCell>{dash(item.card.groupPath)}</TableCell>}
                      <TableCell>{UNITS[item.card.unit]?.short ?? '—'}</TableCell>
                      {cols.purchase && <TableCell className="tabular-nums">{priceText(item.card.purchasePrice, item.card.purchaseCurrency)}</TableCell>}
                      <TableCell className="tabular-nums">{priceText(item.card.salePrice, item.card.saleCurrency)}</TableCell>
                      {cols.quantity && <TableCell className="tabular-nums">{dash(item.quantity)}</TableCell>}
                      {cols.minStock && <TableCell className="tabular-nums">{dash(item.minStock)}</TableCell>}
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
              </TableBody>
            </Table>
          </div>
        </>
      )}
    </FullscreenView>
    {/* перегляд фото — поруч, а не всередині вікна перевірки: Esc і × закривають лише його */}
    <SourcesViewer viewing={viewing} onClose={() => setViewing(null)} />
    </>
  )
}
