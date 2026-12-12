/**
 * Вхід у «Прихід з накладної» з чернетки приходу (pages/stock-doc-page.jsx) — одна тиха кнопка «З накладної» (власник
 * 2026-12-12: «загрузка файла накдной сделай выбор или фото с галереии или файл из файлов типо»):
 *   телефон — шторка-вибір: «Сфотографувати» (камера), «Фото з галереї», «Файл накладної» (Excel / CSV / PDF чи фото);
 *   ПК — одразу вікно вибору файлу (Excel / CSV / PDF; фото накладної — теж, читається так само). Камера — лише на телефоні.
 * Фото (кілька сторінок) → вікно зі знятими сторінками → «Розпізнати»; таблиця й PDF з текстом → одразу перевірка;
 * PDF-скан → розпізнавання, як фото.
 * Накладна вже читається чи чекає перевірки — замість кнопки «Перевірити накладну».
 */
import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Camera, FileSpreadsheet, FileText, ImagePlus, ScanText, X } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { PhoneSheet } from '@/components/phone-sheet'
import { ListBox, ListRow } from '@/components/list-box'
import { useWideScreen } from '@/hooks/use-media-query'
import { useInvoice } from '@/hooks/use-invoice'
import { startFileImport, startPdfImport, startPhotoImport } from '@/lib/invoice-import'
import { showNotice } from '@/lib/notices'
import { plural } from '@/lib/plural'
import { locationStockPath } from '@/lib/routes'

export const invoicePath = (networkId, kind, storeId, docId) => `${locationStockPath(networkId, kind, storeId, docId)}/invoice`

const MAX_PAGES = 6
const SHEETS = '.xlsx,.xls,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel,text/csv'
const PDF = '.pdf,application/pdf'
const isPdf = (file) => file.type === 'application/pdf' || /\.pdf$/i.test(file.name)
const isImage = (file) => file.type.startsWith('image/') || /\.(jpe?g|png|webp|heic|heif|bmp)$/i.test(file.name)

export function InvoiceEntry({ network, store, kind, doc }) {
  const wide = useWideScreen()
  const navigate = useNavigate()
  const rec = useInvoice(doc.id)
  const camera = useRef(null)
  const gallery = useRef(null)
  const files = useRef(null)
  const [choosing, setChoosing] = useState(false)
  const [pages, setPages] = useState([])
  const [busy, setBusy] = useState(false)
  const path = invoicePath(network.id, kind, store.id, doc.id)
  // фото читає браузер (розпізнавач — з сайту); програма для Windows — лише таблиці
  const desktopApp = Boolean(window.ebox?.desktop)
  const phone = !wide && !desktopApp

  const readSheet = async (file) => {
    setBusy(true)
    try {
      const result = await startFileImport({ doc, store, kind, file })
      if (result.error) showNotice({ title: 'Не вдалося прочитати файл', text: result.error, tone: 'error' })
      else navigate(path)
    } catch (err) {
      showNotice({ title: 'Не вдалося прочитати файл', text: err?.message || 'Перевірте, що це таблиця Excel чи CSV.', tone: 'error' })
    } finally {
      setBusy(false)
    }
  }
  const readPdf = async (file) => {
    setBusy(true)
    try {
      const result = await startPdfImport({ doc, store, kind, file })
      if (result.error) showNotice({ title: 'Не вдалося прочитати PDF', text: result.error, tone: 'error' })
      else navigate(path)
    } catch (err) {
      showNotice({ title: 'Не вдалося прочитати PDF', text: navigator.onLine === false ? 'Немає зв’язку — перевірте інтернет.' : err?.message || 'Спробуйте ще раз.', tone: 'error' })
    } finally {
      setBusy(false)
    }
  }
  /** Вибрані файли: PDF і таблиця → одразу читаємо; фото → телефон: до сторінок у вікні, ПК: одразу розпізнаємо. */
  const takeFiles = async (list) => {
    const pdf = list.find(isPdf)
    if (pdf) return readPdf(pdf)
    const sheet = list.find((f) => !isImage(f))
    if (sheet) return readSheet(sheet)
    const images = list.filter(isImage).slice(0, MAX_PAGES)
    if (!images.length) return
    if (phone) {
      setPages((p) => [...p, ...images].slice(0, MAX_PAGES))
      return
    }
    await startPhotoImport({ doc, store, kind, files: images })
    navigate(path)
  }
  const onFiles = (e) => {
    const list = [...(e.target.files ?? [])]
    e.target.value = ''
    takeFiles(list)
  }
  const pick = (ref) => {
    setChoosing(false)
    ref.current?.click()
  }

  if (rec === undefined) return null
  if (rec) {
    return (
      <Button type="button" variant="secondary" onClick={() => navigate(path)}>
        <ScanText aria-hidden="true" />
        {rec.status === 'reading' ? 'Читаю накладну…' : 'Перевірити накладну'}
      </Button>
    )
  }
  return (
    <>
      <Button type="button" variant="secondary" disabled={busy} aria-haspopup="dialog" onClick={() => (phone ? setChoosing(true) : files.current?.click())}>
        <FileText aria-hidden="true" />З накладної
      </Button>
      <input ref={camera} type="file" accept="image/*" capture="environment" hidden onChange={onFiles} />
      <input ref={gallery} type="file" accept="image/*" multiple hidden onChange={onFiles} />
      <input ref={files} type="file" accept={desktopApp ? SHEETS : `${SHEETS},${PDF},image/*`} multiple={!desktopApp} hidden onChange={onFiles} />
      <ChoiceDialog open={choosing} onOpenChange={setChoosing} onCamera={() => pick(camera)} onGallery={() => pick(gallery)} onFile={() => pick(files)} />
      <CaptureDialog
        pages={pages}
        onRemove={(i) => setPages((p) => p.filter((_, j) => j !== i))}
        onClose={() => setPages([])}
        onMore={() => camera.current?.click()}
        onGallery={() => gallery.current?.click()}
        onRead={async () => {
          const list = pages
          setPages([])
          await startPhotoImport({ doc, store, kind, files: list })
          navigate(path)
        }}
      />
    </>
  )
}

/** Телефон: звідки накладна — шторкою знизу, рядками списку (значок · назва · пояснення). */
function ChoiceDialog({ open, onOpenChange, onCamera, onGallery, onFile }) {
  return (
    <PhoneSheet open={open} onOpenChange={onOpenChange} title="З накладної" description="Сфотографувати, вибрати фото чи файл накладної" heading>
      <ListBox as="ul" aria-label="Звідки накладна">
        <li>
          <ListRow as="button" icon={Camera} title="Сфотографувати" description="Кожен аркуш окремо" onClick={onCamera} />
        </li>
        <li>
          <ListRow as="button" icon={ImagePlus} title="Фото з галереї" description="Одне чи кілька фото" onClick={onGallery} />
        </li>
        <li>
          <ListRow as="button" icon={FileSpreadsheet} title="Файл накладної" description="Excel, CSV, PDF чи фото" onClick={onFile} />
        </li>
      </ListBox>
    </PhoneSheet>
  )
}

/** Зняті сторінки: мініатюри з ×, «Ще сторінка» (камера), «З галереї», «Розпізнати · N сторінки». */
function CaptureDialog({ pages, onRemove, onClose, onMore, onGallery, onRead }) {
  const [urls, setUrls] = useState([])
  useEffect(() => {
    const made = pages.map((f) => URL.createObjectURL(f))
    setUrls(made)
    return () => made.forEach((u) => URL.revokeObjectURL(u))
  }, [pages])
  return (
    <Dialog open={pages.length > 0} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="sm:max-w-lg" onOpenAutoFocus={(event) => event.preventDefault()}>
        <DialogHeader>
          <DialogTitle>Фото накладної</DialogTitle>
        </DialogHeader>
        <div className="flex flex-col gap-3">
          <ul aria-label="Сторінки" className="grid grid-cols-3 gap-3">
            {urls.map((url, i) => (
              <li key={url} className="flex min-w-0 flex-col gap-1">
                <img src={url} alt={`Сторінка ${i + 1}`} className="aspect-[3/4] w-full rounded-md border border-gs-line object-cover" />
                <span className="flex items-center justify-between gap-1">
                  <span className="text-xs text-muted-foreground tabular-nums">Стор. {i + 1}</span>
                  <Button type="button" variant="secondary" size="icon" aria-label={`Прибрати сторінку ${i + 1}`} onClick={() => onRemove(i)}>
                    <X aria-hidden="true" />
                  </Button>
                </span>
              </li>
            ))}
          </ul>
          <p className="text-sm text-muted-foreground">Уся сторінка в кадрі, рівно й без відблисків. Накладна на кількох аркушах — додайте кожен.</p>
        </div>
        <DialogFooter className="flex-col gap-3 sm:flex-col">
          <div className="flex w-full gap-3">
            <Button type="button" variant="secondary" className="min-w-0 flex-1" onClick={onGallery} disabled={pages.length >= MAX_PAGES}>
              <ImagePlus aria-hidden="true" />З галереї
            </Button>
            <Button type="button" variant="secondary" className="min-w-0 flex-1" onClick={onMore} disabled={pages.length >= MAX_PAGES}>
              <Camera aria-hidden="true" />
              Ще сторінка
            </Button>
          </div>
          <Button type="button" className="w-full" onClick={onRead}>
            <ScanText aria-hidden="true" />
            Розпізнати · {plural(pages.length, ['сторінка', 'сторінки', 'сторінок'])}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
