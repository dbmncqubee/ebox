import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { AlertCircle, ChevronDown, CopyCheck, Download, FileDown, FileSpreadsheet, Image as ImageIcon, Loader2, Replace, SkipForward, Upload } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { addCurrency, can } from '@/lib/networks'
import { showNotice } from '@/lib/notices'
import { importProducts } from '@/lib/products'
import { ensureGroups } from '@/lib/product-groups'
import { exportProductsXlsx, parseProductsFiles, productsTemplate } from '@/lib/products-excel'
import { TemplatePreview } from '@/components/template-preview'
import { fetchPhotoByUrl, storePhoto } from '@/lib/photos'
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
          onProgress: (part) => setPreview((prev) => (prev?.id === id ? { ...prev, ...part } : prev)),
        }
      )
      setPreview((prev) => (prev?.id === id ? { ...parsed, id, loading: false, fileName: names } : prev))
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
    sourceUrl(sources[0]).then((u) => alive && setUrl(u))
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

function ImportDialog({ network, store, preview, readError, onOpenChange }) {
  const [busy, setBusy] = useState(false)
  const [progress] = useState(createProgress)
  const setProgress = progress.set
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
  // вікно закрили — звільняємо прочитані фото
  useEffect(() => {
    if (!open) releaseSourceUrls()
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
  const colCount = 6 + [cols.photos, cols.group, cols.purchase, cols.quantity, cols.minStock].filter(Boolean).length
  // поки файл читається: «Відкриваємо файл…» → «Читаємо рядки: 1 200 з 6 535…»
  const readingText =
    preview?.stage === 'rows' && preview.total
      ? `Читаємо рядки: ${(preview.done ?? 0).toLocaleString('uk')} з ${preview.total.toLocaleString('uk')}…`
      : 'Відкриваємо файл…'

  const apply = async () => {
    setBusy(true)
    setError('')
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
      const grouped = items.map((i) => {
        if (i.card.groupPath === undefined) return i
        const { groupPath: path, ...card } = i.card
        return { ...i, card: { ...card, groupId: path ? (groupIds.get(path) ?? '') : '' } }
      })
      // фото з файлу (архів, вибрані файли, посилання): стиснути, як при додаванні вручну (800px WebP),
      // і зберегти окремими файлами «ph:…» (lib/photos.js); у фонових потоках на всіх ядрах (lib/image.js),
      // готові легкі фото до 800px — як є; лічильник на екрані — не частіше ніж раз на 200 мс
      const tasks = grouped.flatMap((item, i) => (item.photoSources ?? []).map((source, n) => ({ i, n, source, row: item.row })))
      const refs = grouped.map(() => [])
      const photoProblems = []
      let next = 0
      let done = 0
      let shownAt = 0
      const worker = async () => {
        while (next < tasks.length) {
          const task = tasks[next++]
          try {
            const file = task.source.url ? urlFile(await fetchPhotoByUrl(task.source.url), task.source.url) : await task.source.load()
            const { blob, hash } = await prepareProductPhoto(file)
            refs[task.i][task.n] = await storePhoto(blob, hash)
          } catch (err) {
            photoProblems.push(`Рядок ${task.row}: ${err?.message || `не вдалося прочитати фото «${task.source.name}»`}`)
          } finally {
            done++
            if (done === tasks.length || Date.now() - shownAt > 200) {
              shownAt = Date.now()
              setProgress(`Фото ${done} з ${tasks.length}…`)
            }
          }
        }
      }
      if (tasks.length) {
        setProgress(`Фото 0 з ${tasks.length}…`)
        // з запасом до потоків: поки одні фото стискаються, інші читаються з архіву й записуються
        await Promise.all(Array.from({ length: Math.min(photoThreads() * 2, tasks.length) }, worker))
      }
      const ready = grouped.map(({ photoSources: _sources, existing: _existing, ...item }, i) => {
        const photos = refs[i].filter(Boolean)
        return photos.length ? { ...item, card: { ...item.card, photos } } : item
      })
      setProgress('')
      const result = await importProducts(network.id, store.id, ready)
      const savedPhotos = ready.reduce((sum, i) => sum + (i.card.photos?.length ?? 0), 0)
      // кількість у цій точці — одна проведена інвентаризація «Імпорт з Excel»
      let doc = null
      if (canStock) {
        const idOfRow = new Map([...result.added, ...result.updated].map((r) => [r.row, r.product.id]))
        const changes = items
          .filter((i) => i.quantity !== undefined && idOfRow.has(i.row))
          .map((i) => ({ productId: idOfRow.get(i.row), quantity: Number(String(i.quantity).replace(',', '.')) }))
        if (changes.length) doc = importStock(network.id, store.id, changes)
      }
      const failed = result.errors.length
      const skipped = existing.length - replaced.length
      showNotice({
        title: `Excel: додано ${result.added.length}, замінено ${result.updated.length}${failed ? `, не збережено ${failed}` : ''}`,
        text: [
          `Товари — у «Товари» точки «${store.name}».`,
          skipped > 0 && `Пропущено товарів, що вже були: ${skipped}.`,
          savedPhotos > 0 && `Фото: ${savedPhotos}.`,
          photoProblems.length > 0 &&
            `Не завантажилося ${photoProblems.length} фото: ${photoProblems.slice(0, 3).join('; ')}${photoProblems.length > 3 ? '…' : ''}`,
          newCurrencies.length > 0 && `Додано валюти: ${newCurrencies.join(', ')} — у «Валюти».`,
          doc && `Кількість — документом «Інвентаризація» № ${doc.number} в «Облік».`,
        ]
          .filter(Boolean)
          .join(' '),
      })
      if (failed) {
        setError(result.errors.map((e) => `Рядок ${e.row}: ${e.message}`).join('\n'))
      } else {
        onOpenChange(false)
      }
    } catch (err) {
      setError(err?.message || 'Не вдалося завантажити. Спробуйте ще раз.')
    } finally {
      setBusy(false)
      setProgress('')
    }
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
      onOpenChange={(value) => !busy && onOpenChange(value)}
      title="Завантаження з Excel"
      caption={preview?.fileName}
      bodyClassName="overflow-hidden"
      footer={
        <Button type="button" className="max-sm:flex-1" disabled={busy || loading || items.length === 0 || Boolean(readError)} onClick={apply}>
          {busy || loading ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Upload aria-hidden="true" />}
          {busy ? (
            <ProgressText store={progress} fallback="Завантажуємо…" />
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
