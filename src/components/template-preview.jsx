import { useState } from 'react'
import { Download, FileArchive, Loader2 } from 'lucide-react'

import { FullscreenView } from '@/components/fullscreen-view'
import { IconBox } from '@/components/list-box'
import { TemplateArchive } from '@/components/template-archive'
import { Button } from '@/components/ui/button'
import { columnLetter, writeTemplateXlsx } from '@/lib/excel-template'
import { showNotice } from '@/lib/notices'
import { cn } from '@/lib/utils'

const EMPTY_ROWS = 4
// аркуш як в Excel (рішення власника 2026-11-20 — «не видно таблицю, ніби просто лист») у КАРТЦІ, як усі таблиці (варіант «А»,
// 2026-12-03): довкола — лінія 1px і заокруглення 20px; усередині сітка лише між клітинками (праворуч і знизу, крайні — без),
// літери стовпців і номери рядків — м’яка смуга, як шапка таблиці-картки; від краю картки до тексту — 12px
const LINES = 'border-r border-b border-gs-line last:border-r-0 [tr:last-child>&]:border-b-0'
const CELL = cn('h-10 bg-gs-bg px-3 text-left text-sm whitespace-nowrap', LINES)
const EDGE = cn('h-10 bg-gs-a100 px-3 text-center text-xs font-semibold text-muted-foreground tabular-nums', LINES)

/**
 * Шаблон Excel спершу — на весь екран програми (FullscreenView), щоб було видно, ЯК має бути, ще до файлу:
 *   пояснення одним рядком → аркуш як в Excel (літери стовпців, номери рядків; 1 — назви стовпців, 2 — приклад,
 *   далі порожні рядки) → «Що писати в стовпцях» (літера → назва, «обов’язково» → підказка сірим);
 *   нижня панель — «Завантажити шаблон» (файл .xlsx у «Завантаження»; після — сповіщення і вікно закривається).
 * template — lib/excel-template ({ title, sheet, fileName, columns }); what — «товар» / «покупець» (для пояснення);
 * doneText — текст сповіщення після завантаження.
 * template.archive (товари) — ще й схема архіву .zip з фото (components/template-archive) і кнопка «Приклад архіву .zip»
 * (onArchive — завантажити архів-приклад).
 */
export function TemplatePreview({ template, what, doneText, open, onOpenChange, onArchive }) {
  const [busy, setBusy] = useState(false)
  const [zipping, setZipping] = useState(false)
  const archive = template?.archive
  const downloadArchive = async () => {
    setZipping(true)
    try {
      await onArchive(template)
      showNotice({ title: `Приклад ${archive.zip} завантажено`, text: 'Розпакуйте, замініть приклад своїми товарами й фото, стисніть назад у .zip і натисніть «Завантажити з Excel».' })
    } catch (err) {
      showNotice({ title: 'Не вдалося створити архів', text: err?.message || 'Спробуйте ще раз.' })
    } finally {
      setZipping(false)
    }
  }
  const columns = template?.columns ?? []

  const download = async () => {
    setBusy(true)
    try {
      await writeTemplateXlsx(template)
      showNotice({ title: 'Шаблон завантажено', text: doneText })
      onOpenChange(false)
    } catch (err) {
      showNotice({ title: 'Не вдалося створити шаблон', text: err?.message || 'Спробуйте ще раз.' })
    } finally {
      setBusy(false)
    }
  }

  return (
    <FullscreenView
      open={open}
      onOpenChange={onOpenChange}
      title={template?.title ?? 'Шаблон'}
      caption="Excel"
      footer={
        <>
          {archive && onArchive && (
            <Button type="button" variant="secondary" className="max-sm:flex-1" disabled={zipping} onClick={downloadArchive}>
              {zipping ? <Loader2 className="animate-spin" aria-hidden="true" /> : <FileArchive aria-hidden="true" />}
              {zipping ? 'Створюємо…' : 'Приклад архіву .zip'}
            </Button>
          )}
          <Button type="button" className="max-sm:flex-1" disabled={busy || !template} onClick={download}>
            {busy ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Download aria-hidden="true" />}
            {busy ? 'Створюємо…' : 'Завантажити шаблон'}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <p className="max-w-3xl text-sm text-muted-foreground">
          Так має виглядати таблиця. Рядок 1 — назви стовпців, їх не змінюйте. Далі кожен рядок — один {what}. Рядок 2 — приклад: замініть
          його своїми даними. Зайві стовпці можна не заповнювати.
        </p>

        {/* аркуш як в Excel: на всю ширину (порожнечі праворуч немає — рішення власника 2026-11-19);
            вузький екран — прокручується вбік сам, сторінка — ні */}
        <div data-keep-frame="" className="max-w-full overflow-x-auto rounded-xl border border-gs-line bg-gs-bg">
          <table className="w-full border-separate border-spacing-0" aria-label={`Як має виглядати ${template?.sheet ?? 'таблиця'}`}>
            <thead>
              <tr>
                <th className={cn(EDGE, 'w-10')} aria-hidden="true" />
                {columns.map((c, i) => (
                  <th key={c.header} scope="col" className={EDGE}>
                    {columnLetter(i)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              <tr>
                <th scope="row" className={EDGE}>1</th>
                {columns.map((c) => (
                  <td key={c.header} className={cn(CELL, 'font-medium')} style={{ minWidth: `${Math.max(12, c.header.length + 2)}ch` }}>
                    {c.header}
                  </td>
                ))}
              </tr>
              <tr>
                <th scope="row" className={EDGE}>2</th>
                {columns.map((c) => (
                  <td key={c.header} className={CELL}>
                    {String(c.sample ?? '')}
                  </td>
                ))}
              </tr>
              {Array.from({ length: EMPTY_ROWS }, (_, r) => (
                <tr key={r} aria-hidden="true">
                  <th className={EDGE}>{r + 3}</th>
                  {columns.map((c) => (
                    <td key={c.header} className={CELL} />
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* стовпці — плитками в кілька колонок (2 з sm, 3 з lg, 4 з 2xl), щоб не було порожнечі праворуч */}
        <section aria-label="Що писати в стовпцях" className="flex flex-col gap-3">
          <h3 className="text-base font-semibold">Що писати в стовпцях</h3>
          <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
            {columns.map((c, i) => (
              <li key={c.header} className="surface flex min-h-14 items-start gap-2 rounded-xl p-3">
                <IconBox className="text-sm font-medium">{columnLetter(i)}</IconBox>
                <span className="flex min-w-0 flex-1 flex-col gap-1">
                  <span className="text-sm font-medium">
                    {c.header}
                    {c.required && <span className="font-normal text-primary"> · обов’язково</span>}
                  </span>
                  {c.hint && <span className="text-xs text-muted-foreground">{c.hint.replace(/^Обов’язково\.\s*/, '')}</span>}
                </span>
              </li>
            ))}
          </ul>
        </section>

        {archive && <TemplateArchive archive={archive} />}
      </div>
    </FullscreenView>
  )
}
