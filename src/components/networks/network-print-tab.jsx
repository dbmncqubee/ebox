import { lazy, Suspense, useState } from 'react'
import { Copy, Loader2, Pencil, Plus, ReceiptText, Star } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { ConfirmDeleteButton } from '@/components/confirm-delete-button'
import { LabelPreview } from '@/components/products/product-label'
import {
  deleteLabelTemplate,
  duplicateLabelTemplate,
  LABEL_SAMPLE as SAMPLE,
  labelTemplatesOf,
  mainLabelTemplate,
  setMainLabelTemplate,
  templateSize,
} from '@/lib/label-templates'
import { receiptLayoutOf, receiptLayoutSummary } from '@/lib/receipt-layout'
import { Hint } from '@/components/ui/tooltip'
import { ListBox } from '@/components/list-box'

// конструктори етикетки й чека — окремими файлами: вантажаться, коли відкривають вкладку «Друк» (швидший запуск)
const LabelDesigner = lazy(() => import('@/components/networks/label-designer').then((m) => ({ default: m.LabelDesigner })))
const ReceiptDesigner = lazy(() => import('@/components/networks/receipt-designer').then((m) => ({ default: m.ReceiptDesigner })))

/**
 * Вкладка «Друк» налаштувань мережі: шаблони етикеток (спільні для мережі).
 * Заголовок «Етикетки» → «Нова етикетка» праворуч; список шаблонів у рамці (рядки з лінією).
 * Рядок: мініатюра (64×48) → назва і розмір → ★ основний (зафарбована), копія, видалити
 * (іконки 40px через 4px) → «Редагувати» (конструктор етикетки). Щонайменше один шаблон; основним друкуємо.
 * Під етикетками (12px, без лінії) — «Чеки»: один вигляд чека на мережу (рядок у рамці: значок 64×48 →
 * «Чек, видатковий чек, Z-звіт» і «Стрічка N мм · шрифт» → «Редагувати» — конструктор чека).
 */
export function NetworkPrintTab({ network }) {
  const templates = labelTemplatesOf(network)
  const main = mainLabelTemplate(network)
  // null — закрито; 'new' — новий шаблон; id — редагування
  const [dialogFor, setDialogFor] = useState(null)
  const [receiptOpen, setReceiptOpen] = useState(false)
  const receiptLayout = receiptLayoutOf(network)
  const [busy, setBusy] = useState(null)
  const [error, setError] = useState('')
  const editing = templates.find((t) => t.id === dialogFor)

  const run = async (key, job) => {
    setBusy(key)
    setError('')
    try {
      await job()
    } catch (err) {
      setError(err?.message || 'Не вдалося зберегти зміни. Спробуйте ще раз.')
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="flex flex-col gap-8">
      <section aria-labelledby="print-labels-title" className="flex flex-col gap-3">
        <div className="flex min-h-9 flex-wrap items-center justify-between gap-3">
          <h3 id="print-labels-title" className="text-lg leading-6 font-semibold">
            Етикетки
          </h3>
          {/* лише для етикеток (чек — один, стандартний): кнопка біля «Етикетки» й каже, що саме створюємо (рішення власника 2026-11-29) */}
          <Button type="button" aria-haspopup="dialog" onClick={() => setDialogFor('new')}>
            <Plus aria-hidden="true" />
            Нова етикетка
          </Button>
        </div>

        <ListBox as="ul">
          {templates.map((template) => {
            const isMain = template.id === main.id
            return (
              <li
                key={template.id}
                className="@container px-4 py-3"
              >
                {/* рядок вузький (вікно налаштувань) — кнопки під назвою; широкий — усе в один ряд */}
                <div className="flex flex-col gap-3 @lg:flex-row @lg:items-center @lg:gap-3">
                  {/* мініатюра → назва і розмір, 16px */}
                  <div className="flex min-w-0 flex-1 items-center gap-3">
                    <LabelPreview
                      template={template}
                      product={SAMPLE.product}
                      priceText={SAMPLE.price}
                      context={{ storeName: network.stores[0]?.name || 'Назва магазину' }}
                      fit={{ width: 64, height: 48 }}
                    />
                    {/* назва → розмір, 4px; по центру мініатюри, займає все вільне місце */}
                    <div className="flex min-w-0 flex-1 flex-col justify-center gap-1">
                      <span className="text-sm font-medium break-words">{template.name}</span>
                      <span className="text-xs text-muted-foreground">{templateSize(template)}</span>
                    </div>
                  </div>
                  {/* ★ → копія → видалити (4px) → «Редагувати» (16px) */}
                  <div className="flex items-center justify-end gap-3">
                    <Hint label={isMain ? 'Основний шаблон' : 'Зробити основним'}>
                    <Button
                      type="button"
                      variant="secondary"
                      size="icon"
                      aria-label={isMain ? `«${template.name}» — основний шаблон` : `Зробити «${template.name}» основним`}
                      aria-pressed={isMain}
                      disabled={busy !== null}
                      className={isMain ? 'pointer-events-none' : 'text-muted-foreground hover:text-foreground'}
                      onClick={() => !isMain && run(`main-${template.id}`, () => setMainLabelTemplate(network.id, template.id))}
                    >
                      {busy === `main-${template.id}` ? (
                        <Loader2 className="animate-spin" aria-hidden="true" />
                      ) : (
                        <Star aria-hidden="true" className={isMain ? 'fill-gs-amber text-gs-amber' : undefined} />
                      )}
                    </Button>
                    </Hint>
                    <Hint label="Копіювати">
                    <Button
                      type="button"
                      variant="secondary"
                      size="icon"
                      aria-label={`Копіювати «${template.name}»`}
                      disabled={busy !== null}
                      className="text-muted-foreground hover:text-foreground"
                      onClick={() => run(`copy-${template.id}`, () => duplicateLabelTemplate(network.id, template.id))}
                    >
                      {busy === `copy-${template.id}` ? (
                        <Loader2 className="animate-spin" aria-hidden="true" />
                      ) : (
                        <Copy aria-hidden="true" />
                      )}
                    </Button>
                    </Hint>
                    {templates.length > 1 && (
                      <ConfirmDeleteButton
                        iconOnly
                        label={`Видалити «${template.name}»`}
                        title={`Видалити шаблон «${template.name}»?`}
                        description={
                          isMain
                            ? 'Це основний шаблон — основним стане перший із решти. Цю дію не можна скасувати.'
                            : 'Цю дію не можна скасувати.'
                        }
                        errorMessage="Не вдалося видалити шаблон. Спробуйте ще раз."
                        onDelete={() => deleteLabelTemplate(network.id, template.id)}
                      />
                    )}
                    <Button
                      type="button"
                      variant="secondary"
                      className="ml-3"
                      aria-haspopup="dialog"
                      onClick={() => setDialogFor(template.id)}
                    >
                      <Pencil aria-hidden="true" />
                      Редагувати
                    </Button>
                  </div>
                </div>
              </li>
            )
          })}
        </ListBox>

        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
      </section>

      {/* Чеки: один вигляд на мережу — конструктор чека */}
      <section aria-labelledby="print-receipts-title" className="flex flex-col gap-3">
        <h3 id="print-receipts-title" className="flex min-h-9 items-center text-lg leading-6 font-semibold">
          Чеки
        </h3>
        {/* рядок у рамці — як рядки етикеток вище */}
        <ListBox>
          <div className="flex flex-col gap-3 px-4 py-3 @lg:flex-row @lg:items-center @lg:gap-3">
            <div className="flex min-w-0 flex-1 items-center gap-3">
              {/* значок — білий «папірець» 64×48, як мініатюри етикеток */}
              <div className="flex h-12 w-16 shrink-0 items-center justify-center rounded-md bg-white shadow-gs-border text-gs-700">
                {receiptLayout.logo ? (
                  <img src={receiptLayout.logo} alt="" className="max-h-10 max-w-14 object-contain" />
                ) : (
                  <ReceiptText className="size-6" aria-hidden="true" />
                )}
              </div>
              <div className="flex min-w-0 flex-1 flex-col justify-center gap-1">
                <span className="text-sm font-medium">Чек, видатковий чек, Z-звіт</span>
                <span className="text-xs text-muted-foreground">{receiptLayoutSummary(receiptLayout)}</span>
              </div>
            </div>
            <div className="flex justify-end">
              <Button type="button" variant="secondary" aria-haspopup="dialog" onClick={() => setReceiptOpen(true)}>
                <Pencil aria-hidden="true" />
                Редагувати
              </Button>
            </div>
          </div>
        </ListBox>
      </section>

      <Suspense fallback={null}>
        <ReceiptDesigner network={network} open={receiptOpen} onOpenChange={setReceiptOpen} />

        <LabelDesigner
          network={network}
          template={editing ?? null}
          open={dialogFor === 'new' || Boolean(editing)}
          onOpenChange={(open) => !open && setDialogFor(null)}
        />
      </Suspense>
    </div>
  )
}

