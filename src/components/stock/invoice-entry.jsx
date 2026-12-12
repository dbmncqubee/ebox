/**
 * Вхід у «Прихід з накладної» з чернетки приходу (pages/stock-doc-page.jsx) — одна тиха кнопка «З накладної»: одразу вікно
 * вибору файлу (власник 2026-12-12: «функцию накладная по фото вообще удали только файл!»).
 *   Сайт (ПК і телефон): Excel, CSV чи PDF з текстом; програма для Windows — Excel і CSV (pdf.js береться з сайту).
 * Файл прочитано → сторінка перевірки; таблиці товарів немає, PDF-скан чи фото — коротке пояснення, що потрібен файл.
 * Накладна вже чекає перевірки — замість кнопки «Перевірити накладну».
 */
import { useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { FileText, ScanText } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { useInvoice } from '@/hooks/use-invoice'
import { startFileImport, startPdfImport } from '@/lib/invoice-import'
import { showNotice } from '@/lib/notices'
import { locationStockPath } from '@/lib/routes'

export const invoicePath = (networkId, kind, storeId, docId) => `${locationStockPath(networkId, kind, storeId, docId)}/invoice`

const SHEETS = '.xlsx,.xls,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel,text/csv'
const PDF = '.pdf,application/pdf'
const isPdf = (file) => file.type === 'application/pdf' || /\.pdf$/i.test(file.name)
const isSheet = (file) => /\.(xlsx|xls|csv)$/i.test(file.name)

export function InvoiceEntry({ network, store, kind, doc }) {
  const navigate = useNavigate()
  const rec = useInvoice(doc.id)
  const input = useRef(null)
  const [busy, setBusy] = useState(false)
  const path = invoicePath(network.id, kind, store.id, doc.id)
  const desktopApp = Boolean(window.ebox?.desktop)
  const kinds = desktopApp ? 'Excel чи CSV' : 'Excel, CSV чи PDF з програми постачальника'

  const read = async (file) => {
    const fail = (text) => showNotice({ title: 'Не вдалося прочитати накладну', text, tone: 'error' })
    // фото накладної не читаємо (власник 2026-12-12) — лише файл з текстом
    if (!(isSheet(file) || (!desktopApp && isPdf(file)))) return fail(`Потрібен файл накладної: ${kinds}.`)
    setBusy(true)
    try {
      const result = isPdf(file) ? await startPdfImport({ doc, store, kind, file }) : await startFileImport({ doc, store, kind, file })
      if (result.error) fail(result.error)
      else navigate(path)
    } catch (err) {
      fail(err?.message || `Перевірте, що це ${kinds}.`)
    } finally {
      setBusy(false)
    }
  }

  if (rec === undefined) return null
  if (rec) {
    return (
      <Button type="button" variant="secondary" onClick={() => navigate(path)}>
        <ScanText aria-hidden="true" />
        Перевірити накладну
      </Button>
    )
  }
  return (
    <>
      <Button type="button" variant="secondary" disabled={busy} aria-busy={busy || undefined} onClick={() => input.current?.click()}>
        <FileText aria-hidden="true" />З накладної
      </Button>
      <input
        ref={input}
        type="file"
        accept={desktopApp ? SHEETS : `${SHEETS},${PDF}`}
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0]
          e.target.value = ''
          if (file) read(file)
        }}
      />
    </>
  )
}
