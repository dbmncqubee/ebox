import { useState } from 'react'
import { Download, Loader2 } from 'lucide-react'

import { FullscreenView } from '@/components/fullscreen-view'
import { IconBox } from '@/components/list-box'
import { Button } from '@/components/ui/button'
import { columnLetter, writeTemplateXlsx } from '@/lib/excel-template'
import { showNotice } from '@/lib/notices'
import { cn } from '@/lib/utils'

const EMPTY_ROWS = 4
// аркуш як в Excel (рішення власника 2026-11-20 — «не видно таблицю, ніби просто лист»): клітинки — підкладка поля,
// заголовки рядків і стовпців — тло поля, сітка — колір тексту 12 % (видно і на напівпрозорому блоці у вікні)
const CELL = 'h-9 border border-foreground/12 bg-(--field-bg) px-2 text-left text-sm whitespace-nowrap'
const EDGE = 'h-9 border border-foreground/12 bg-control px-2 text-center text-xs font-normal text-muted-foreground tabular-nums'

/**
 * Шаблон Excel спершу — на весь екран програми (FullscreenView), щоб було видно, ЯК має бути, ще до файлу:
 *   пояснення одним рядком → аркуш як в Excel (літери стовпців, номери рядків; 1 — назви стовпців, 2 — приклад,
 *   далі порожні рядки) → «Що писати в стовпцях» (літера → назва, «обов’язково» → підказка сірим);
 *   нижня панель — «Завантажити шаблон» (файл .xlsx у «Завантаження»; після — сповіщення і вікно закривається).
 * template — lib/excel-template ({ title, sheet, fileName, columns }); what — «товар» / «покупець» (для пояснення);
 * doneText — текст сповіщення після завантаження.
 */
export function TemplatePreview({ template, what, doneText, open, onOpenChange }) {
  const [busy, setBusy] = useState(false)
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
        <Button type="button" className="max-sm:flex-1" disabled={busy || !template} onClick={download}>
          {busy ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Download aria-hidden="true" />}
          {busy ? 'Створюємо…' : 'Завантажити шаблон'}
        </Button>
      }
    >
      <div className="flex flex-col gap-2">
        <p className="max-w-3xl text-sm text-muted-foreground">
          Так має виглядати таблиця. Рядок 1 — назви стовпців, їх не змінюйте. Далі кожен рядок — один {what}. Рядок 2 — приклад: замініть
          його своїми даними. Зайві стовпці можна не заповнювати.
        </p>

        {/* аркуш як в Excel: на всю ширину (порожнечі праворуч немає — рішення власника 2026-11-19);
            вузький екран — прокручується вбік сам, сторінка — ні */}
        <div className="max-w-full overflow-x-auto rounded-[24px] surface">
          <table className="w-full border-collapse" aria-label={`Як має виглядати ${template?.sheet ?? 'таблиця'}`}>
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
        <section aria-label="Що писати в стовпцях" className="flex flex-col gap-2">
          <h3 className="text-sm font-medium">Що писати в стовпцях</h3>
          <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
            {columns.map((c, i) => (
              <li key={c.header} className="surface flex min-h-14 items-start gap-2 rounded-[24px] px-4 py-3">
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
      </div>
    </FullscreenView>
  )
}
