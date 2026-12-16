import { useRef, useState } from 'react'
import { AlertCircle, CircleCheck, Loader2, Pencil, Printer, Star } from 'lucide-react'
import { PAPER_SHADOW } from '@/lib/paper-look'

import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { LabelDesigner } from '@/components/networks/label-designer'
import { LabelPreview, labelPrice, printLabel } from '@/components/products/product-label'
import { useRates } from '@/hooks/use-rates'
import { labelTemplatesOf, mainLabelTemplate, templateSize } from '@/lib/label-templates'
import { can, canNetwork } from '@/lib/networks'
import { productEan } from '@/lib/barcode'
import { updateProduct } from '@/lib/products'
import { cn } from '@/lib/utils'
import { roundingOf } from '@/lib/rounding'
import { Hint } from '@/components/ui/tooltip'
import { Segmented } from '@/components/segmented'
import { usePrintOnEnter } from '@/hooks/use-print-on-enter'
import { CopiesField, copiesCount, MAX_COPIES, PrinterField, SAMPLE_PRODUCT } from '@/components/print/print-parts'

/**
 * «Друк етикетки» — перед кожним друком етикетки (кнопка «Етикетка» в панелі товару і
 * «Друкувати етикетку» після збереження товару).
 * З sm два стовпці через 24px: ліворуч перегляд етикетки вибраного шаблону (на сірому тлі, 16px),
 * праворуч «Принтер» (список → «Тест друку»; лише програма для Windows, components/print/print-parts.jsx) → «Шаблон»
 * (заголовок → «Змінити шаблон» праворуч, лише власнику) → шаблони мережі картками 56px через 8px (вибраний — рамка й ✓;
 * основний — ★, вибраний за замовчуванням) → «Копій» (− поле +, 40px). Розділи через 24px. Знизу лише «Друкувати».
 */
/**
 * quantities — Map id товару → кількість (етикетки після приходу, рішення власника 2026-11-22): тоді «Копій» —
 * «Скільки прийшло» (кожному товару стільки етикеток, скільки його в документі; за замовчуванням) або «Однаково».
 */
export function PrintLabelDialog({ network, store, product: single, products: many, quantities = null, open, onOpenChange }) {
  // кілька товарів (галочки на «Товарах») — перегляд першого, друк — кожного по «Копій»
  const list = many?.length ? many : single ? [single] : []
  const product = list[0] ?? null
  const rates = useRates()
  const templates = labelTemplatesOf(network)
  const main = mainLabelTemplate(network)
  const [templateId, setTemplateId] = useState(main.id)
  const [copies, setCopies] = useState('1')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [editing, setEditing] = useState(false)
  const [byQty, setByQty] = useState(true)
  const copiesRef = useRef(null)
  const printRef = usePrintOnEnter()

  // кожне відкриття — основний шаблон і одна копія
  const [wasOpen, setWasOpen] = useState(open)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) {
      setTemplateId(main.id)
      setCopies('1')
      setByQty(true)
      setError('')
    }
  }

  const template = templates.find((t) => t.id === templateId) ?? main
  const count = copiesCount(copies) ?? 0
  const perQty = Boolean(quantities) && byQty
  const validCopies = perQty || count > 0
  // етикеток товару: за кількістю в документі (дробова — вгору: 1,5 кг → 2) або «Копій»
  const copiesOf = (item) => (perQty ? Math.min(MAX_COPIES, Math.max(1, Math.ceil(Number(quantities.get(item.id)) || 1))) : count)
  const totalLabels = list.reduce((acc, item) => acc + copiesOf(item), 0)
  const context = { storeName: store.name }
  const priceText = product ? labelPrice(product, network.currencies ?? [], rates, roundingOf(network)) : ''

  const print = async () => {
    if (!validCopies) return
    setBusy(true)
    setError('')
    try {
      const withBarcode = (template.elements ?? []).some((el) => el.type === 'barcode')
      for (const item of list) {
        if (withBarcode) await keepLabelBarcode(item, network, store)
        await printLabel(item, labelPrice(item, network.currencies ?? [], rates, roundingOf(network)), template, context, copiesOf(item))
      }
      onOpenChange(false)
    } catch (err) {
      setError(err?.message || 'Не вдалося надрукувати. Перевірте принтер.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <Dialog open={open} onOpenChange={(value) => !busy && onOpenChange(value)}>
        <DialogContent
          className="sm:max-w-3xl"
          // фокус одразу в «Копій» (число виділено — можна просто ввести своє і натиснути Enter)
          onOpenAutoFocus={(event) => {
            event.preventDefault()
            copiesRef.current?.focus()
            copiesRef.current?.select()
          }}
        >
          <DialogHeader>
            <DialogTitle className="break-words">
              {list.length > 1 ? 'Друк етикеток' : 'Друк етикетки'}
              {product && (
                <span className="block text-sm font-normal text-muted-foreground">
                  {list.length > 1 ? `${product.name} і ще ${list.length - 1}` : product.name}
                </span>
              )}
            </DialogTitle>
          </DialogHeader>

          {product && (
            <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 sm:items-start">
              {/* grid-cols-1 = minmax(0,1fr): у Safari (iPhone) стовпець без ширини розтягувався під етикетку й вилазив за вікно праворуч */}
              {/* перегляд — вибраний шаблон, так, як буде надрукована */}
              {/* етикетка прямо на тлі вікна, без підкладки; заокруглена, рамка й тінь — варіант B «Рамка й тінь» (власник 2026-12-11) */}
              <div className="flex min-w-0 items-center justify-center p-px">
                <LabelPreview
                  frameClassName="rounded-md ring-1 ring-gs-line"
                  frameStyle={PAPER_SHADOW}
                  template={template}
                  product={product}
                  priceText={priceText}
                  context={context}
                  maxHeight={260}
                  label={`Етикетка «${template.name}»`}
                />
              </div>

              <div className="flex flex-col gap-6">
                {error && (
                  <Alert variant="destructive">
                    <AlertCircle aria-hidden="true" />
                    <AlertDescription>{error}</AlertDescription>
                  </Alert>
                )}

                <PrinterField kind="label" disabled={busy} onTest={() => printLabel(SAMPLE_PRODUCT, '100,00 ₴', template, context, 1)} />

                <section className="flex flex-col gap-3">
                  {/* заголовок → «Змінити шаблон» праворуч (рядок 40px) */}
                  <div className="flex min-h-10 items-center justify-between gap-2">
                    <h3 id="print-template" className="text-sm font-medium">
                      Шаблон
                    </h3>
                    {canNetwork(network, 'print') && (
                      <Button type="button" variant="secondary" onClick={() => setEditing(true)}>
                        <Pencil aria-hidden="true" />
                        Змінити шаблон
                      </Button>
                    )}
                  </div>
                  <div role="radiogroup" aria-labelledby="print-template" className="flex flex-col gap-3">
                    {templates.map((t) => {
                      const active = t.id === template.id
                      return (
                        <button
                          key={t.id}
                          type="button"
                          role="radio"
                          aria-checked={active}
                          onClick={() => setTemplateId(t.id)}
                          className={cn(
                            'flex min-h-14 items-center gap-2 surface rounded-xl p-3 text-left transition-colors outline-none hover:bg-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gs-blue',
                            active && 'border-primary bg-primary/5'
                          )}
                        >
                          <span className="flex min-w-0 flex-1 flex-col gap-1">
                            <span className="flex min-w-0 items-center gap-2 text-sm font-medium">
                              <span className="truncate">{t.name}</span>
                              {t.id === main.id && (
                                <Star
                                  className="size-3.5 shrink-0 fill-gs-amber text-gs-amber"
                                  aria-label="основний"
                                />
                              )}
                            </span>
                            <span className="text-xs text-muted-foreground">{templateSize(t)}</span>
                          </span>
                          {active && <CircleCheck className="size-5 shrink-0 text-gs-accent-ink" aria-hidden="true" />}
                        </button>
                      )
                    })}
                  </div>
                </section>

                {/* після приходу: «Скільки прийшло» (за документом) або «Однаково» (поле «Копій») */}
                {quantities && (
                  <div className="flex flex-col gap-3">
                    <Segmented
                      label="Скільки етикеток"
                      showLabel
                      options={[
                        { value: 'qty', label: 'Скільки прийшло' },
                        { value: 'same', label: 'Однаково' },
                      ]}
                      value={byQty ? 'qty' : 'same'}
                      onChange={(value) => setByQty(value === 'qty')}
                    />
                    {byQty && (
                      <p className="text-sm text-muted-foreground tabular-nums">
                        Кожному товару — стільки, скільки в документі. Разом етикеток: {totalLabels}
                      </p>
                    )}
                  </div>
                )}

                {/* Копій: − поле + — одне ціле 40px */}
                <CopiesField value={copies} onChange={setCopies} inputRef={copiesRef} hidden={perQty} />
              </div>
            </div>
          )}

          <DialogFooter>
            <Hint label="Друкувати">
            <Button ref={printRef} type="button" className="max-sm:flex-1" disabled={busy || !validCopies} onClick={print}>
              {busy ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Printer aria-hidden="true" />}
              {busy ? 'Друкуємо…' : 'Друкувати'}
            </Button>
            </Hint>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {canNetwork(network, 'print') && (
        <LabelDesigner network={network} template={template} open={editing} onOpenChange={setEditing} />
      )}
    </>
  )
}

/**
 * Етикетка товару без штрихкоду — EBox друкує свій код (20… / 21…, lib/barcode productEan). Каса шукає товар лише за штрихкодами
 * з бази (власник 2026-12-10), тож цей код записуємо в товар («Штрихкод»): своя етикетка знаходить товар, чужа з тими самими
 * цифрами — ні (бо в базі він уже зайнятий цим товаром, і другого такого не буде). Без права «Змінювати товари» — лише друк.
 */
async function keepLabelBarcode(product, network, store) {
  if (String(product.code ?? '').trim() || product.altCodes?.length) return
  if (!can(network, store.id, 'productsEdit')) return
  const code = productEan(product)
  try {
    await updateProduct(product.id, store.id, { ...product, code })
  } catch (err) {
    if (err?.code === 'CODE_TAKEN') {
      throw new Error(`Код етикетки ${code} уже є в іншого товару. Додайте «${product.name}» свій штрихкод і надрукуйте знову.`)
    }
    throw err
  }
}
