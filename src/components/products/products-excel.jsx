import { useRef, useState } from 'react'
import { AlertCircle, ChevronDown, Download, FileDown, FileSpreadsheet, Loader2, Upload } from '@/components/icons'

import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { addCurrency, can } from '@/lib/networks'
import { showNotice } from '@/lib/notices'
import { importProducts } from '@/lib/products'
import { ensureGroups } from '@/lib/product-groups'
import { exportProductsXlsx, parseProductsFiles, productsTemplate } from '@/lib/products-excel'
import { TemplatePreview } from '@/components/template-preview'
import { fileToProductPhoto } from '@/lib/image'
import { fetchPhotoByUrl, storePhoto } from '@/lib/photos'
import { isVatPayerNetwork } from '@/lib/prro'
import { importStock } from '@/lib/stock-docs'
import { plural } from '@/lib/plural'
import { ListBox } from '@/components/list-box'

const PRODUCT_FORMS = ['товар', 'товари', 'товарів']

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
        <DropdownMenuItem className="min-h-10" onSelect={onExport}>
          <Download aria-hidden="true" />
          Вивантажити в Excel
        </DropdownMenuItem>
        {canImport && (
          <DropdownMenuItem className="min-h-10" onSelect={pickFile}>
            <Upload aria-hidden="true" />
            Завантажити з Excel
          </DropdownMenuItem>
        )}
        {canImport && (
          <DropdownMenuItem className="min-h-10" onSelect={onTemplate}>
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
    setBusy(true)
    setError('')
    try {
      const parsed = await parseProductsFiles(files, { network, products, showPurchase })
      setPreview({ ...parsed, fileName: names })
    } catch (err) {
      setPreview({ items: [], errors: [], total: 0, fileName: names })
      setError(err?.message || 'Не вдалося прочитати файл. Збережіть його як .xlsx і спробуйте ще раз.')
    } finally {
      setBusy(false)
    }
  }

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
        onOpenChange={(open) => !open && setPreview(null)}
      />
    </>
  )
  return { busy, canImport, onExport, onTemplate, pickFile: () => inputRef.current?.click(), elements }
}

/**
 * Вікно «Завантаження з Excel»: назва файлу → підсумок у рамці (рядки через лінію, 16px / 12px):
 * «Нових товарів» · «Оновити» · «З помилками» → (кількість без прав — попередження) → помилки за
 * рядками Excel («Рядок 5: немає назви»; прокручується). Знизу — «Завантажити N».
 * Після — сповіщення «що сталося і де це» (кількість — документом «Інвентаризація» в «Облік»).
 */
function ImportDialog({ network, store, preview, readError, onOpenChange }) {
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState('')
  const [error, setError] = useState('')
  const open = Boolean(preview)
  const items = preview?.items ?? []
  const errors = preview?.errors ?? []
  const warnings = preview?.warnings ?? []
  const photoCount = preview?.photoCount ?? 0
  const adds = items.filter((i) => i.action === 'add').length
  const updates = items.length - adds
  const withQuantity = items.filter((i) => i.quantity !== undefined).length
  const canStock = can(network, store.id, 'inventory') && can(network, store.id, 'stockPost')
  const newCurrencies = preview?.newCurrencies ?? []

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
      // фото з файлу (архів, вибрані файли, посилання): стиснути, як при додаванні вручну (800px JPEG),
      // і зберегти окремими файлами «ph:…» (lib/photos.js); по 4 одночасно
      const tasks = grouped.flatMap((item, i) => (item.photoSources ?? []).map((source, n) => ({ i, n, source, row: item.row })))
      const refs = grouped.map(() => [])
      const photoProblems = []
      let next = 0
      let done = 0
      const worker = async () => {
        while (next < tasks.length) {
          const task = tasks[next++]
          try {
            const file = task.source.url ? urlFile(await fetchPhotoByUrl(task.source.url), task.source.url) : await task.source.load()
            refs[task.i][task.n] = await storePhoto(await fileToProductPhoto(file))
          } catch (err) {
            photoProblems.push(`Рядок ${task.row}: ${err?.message || `не вдалося прочитати фото «${task.source.name}»`}`)
          } finally {
            setProgress(`Фото ${++done} з ${tasks.length}…`)
          }
        }
      }
      if (tasks.length) {
        setProgress(`Фото 0 з ${tasks.length}…`)
        await Promise.all(Array.from({ length: Math.min(4, tasks.length) }, worker))
      }
      const ready = grouped.map(({ photoSources: _sources, ...item }, i) => {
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
      showNotice({
        title: `Excel: додано ${result.added.length}, оновлено ${result.updated.length}${failed ? `, не збережено ${failed}` : ''}`,
        text: [
          `Товари — у «Товари» точки «${store.name}».`,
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

  const Row = ({ label, value, tone }) => (
    <li className="flex items-center justify-between gap-4 px-4 py-3 text-sm">
      <span className="text-muted-foreground">{label}</span>
      <span className={tone === 'bad' && value > 0 ? 'font-semibold text-destructive tabular-nums' : 'font-semibold tabular-nums'}>{value}</span>
    </li>
  )

  return (
    <Dialog open={open} onOpenChange={(value) => !busy && onOpenChange(value)}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Завантаження з Excel</DialogTitle>
        </DialogHeader>
        <p className="truncate text-sm text-muted-foreground">{preview?.fileName}</p>
        {readError ? (
          <p role="alert" className="flex items-start gap-2 text-sm text-destructive">
            <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            {readError}
          </p>
        ) : (
          <>
            <ListBox as="ul">
              {!preview?.photosOnly && <Row label="Нових товарів" value={adds} />}
              <Row label={preview?.photosOnly ? 'Товарів із новими фото' : 'Оновити'} value={updates} />
              {photoCount > 0 && <Row label="Фото" value={photoCount} />}
              {newCurrencies.length > 0 && <Row label="Нові валюти (додамо у «Валюти»)" value={newCurrencies.join(', ')} />}
              {!preview?.photosOnly && <Row label="З помилками (не завантажаться)" value={errors.length} tone="bad" />}
            </ListBox>
            {withQuantity > 0 && !canStock && (
              <p className="text-sm text-muted-foreground">
                Кількість із файлу не зміниться — немає правил «Інвентаризація» і «Проводити документи».
              </p>
            )}
            {errors.length > 0 && (
              <ul className="flex max-h-48 flex-col gap-1 overflow-y-auto surface rounded-2xl px-4 py-3 text-sm" aria-label="Помилки у файлі">
                {errors.map((e) => (
                  <li key={e.row}>
                    <span className="font-medium">Рядок {e.row}:</span> <span className="text-muted-foreground">{e.message}</span>
                  </li>
                ))}
              </ul>
            )}
            {warnings.length > 0 && (
              <ul className="flex max-h-32 flex-col gap-1 overflow-y-auto surface rounded-2xl px-4 py-3 text-sm text-muted-foreground" aria-label="Фото, яких не знайшли">
                {warnings.map((w) => (
                  <li key={w}>{w}</li>
                ))}
              </ul>
            )}
            {error && (
              <p role="alert" className="text-sm whitespace-pre-line text-destructive">
                {error}
              </p>
            )}
          </>
        )}
        <DialogFooter>
          <Button type="button" className="max-sm:flex-1" disabled={busy || items.length === 0 || Boolean(readError)} onClick={apply}>
            {busy ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Upload aria-hidden="true" />}
            {busy ? progress || 'Завантажуємо…' : `Завантажити ${plural(items.length, PRODUCT_FORMS)}`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
