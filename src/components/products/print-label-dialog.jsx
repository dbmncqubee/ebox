import { useRef, useState } from 'react'
import { AlertCircle, CircleCheck, Loader2, Minus, Pencil, Plus, Printer, Star } from 'lucide-react'

import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { LabelDesigner } from '@/components/networks/label-designer'
import { LabelPreview, labelPrice, printLabel } from '@/components/products/product-label'
import { useRates } from '@/hooks/use-rates'
import { labelTemplatesOf, mainLabelTemplate, templateSize } from '@/lib/label-templates'
import { canNetwork } from '@/lib/networks'
import { cn } from '@/lib/utils'
import { roundingOf } from '@/lib/rounding'
import { Hint } from '@/components/ui/tooltip'

const MAX_COPIES = 999

/**
 * «Друк етикетки» — перед кожним друком етикетки (кнопка «Етикетка» в панелі товару і
 * «Друкувати етикетку» після збереження товару).
 * З sm два стовпці через 24px: ліворуч перегляд етикетки вибраного шаблону (на сірому тлі, 16px),
 * праворуч «Шаблон» (заголовок → «Змінити шаблон» праворуч, лише власнику) → шаблони мережі
 * картками 56px через 8px (вибраний — рамка й ✓; основний — ★, вибраний за замовчуванням) →
 * «Копій» (− поле +, 40px). Розділи через 24px. Знизу лише «Друкувати».
 */
export function PrintLabelDialog({ network, store, product: single, products: many, open, onOpenChange }) {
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
  const copiesRef = useRef(null)

  // кожне відкриття — основний шаблон і одна копія
  const [wasOpen, setWasOpen] = useState(open)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) {
      setTemplateId(main.id)
      setCopies('1')
      setError('')
    }
  }

  const template = templates.find((t) => t.id === templateId) ?? main
  const count = Math.round(Number(copies))
  const validCopies = Number.isFinite(count) && count >= 1 && count <= MAX_COPIES
  const setCount = (value) => setCopies(String(Math.min(MAX_COPIES, Math.max(1, value))))
  const context = { storeName: store.name }
  const priceText = product ? labelPrice(product, network.currencies ?? [], rates, roundingOf(network)) : ''

  const print = async () => {
    if (!validCopies) return
    setBusy(true)
    setError('')
    try {
      for (const item of list) {
        await printLabel(item, labelPrice(item, network.currencies ?? [], rates, roundingOf(network)), template, context, count)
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
            <div className="grid gap-2 sm:grid-cols-2 sm:items-start">
              {/* перегляд — вибраний шаблон, так, як буде надрукована */}
              <div className="flex min-w-0 items-center justify-center rounded-2xl bg-control p-2">
                <LabelPreview
                  template={template}
                  product={product}
                  priceText={priceText}
                  context={context}
                  maxHeight={260}
                  label={`Етикетка «${template.name}»`}
                />
              </div>

              <div className="flex flex-col gap-2">
                {error && (
                  <Alert variant="destructive">
                    <AlertCircle aria-hidden="true" />
                    <AlertDescription>{error}</AlertDescription>
                  </Alert>
                )}

                <section className="flex flex-col gap-2">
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
                  <div role="radiogroup" aria-labelledby="print-template" className="flex flex-col gap-1">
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
                            'flex min-h-14 items-center gap-2 surface rounded-2xl p-2 text-left transition-colors outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring',
                            active && 'border-primary bg-primary/5'
                          )}
                        >
                          <span className="flex min-w-0 flex-1 flex-col gap-1">
                            <span className="flex min-w-0 items-center gap-2 text-sm font-medium">
                              <span className="truncate">{t.name}</span>
                              {t.id === main.id && (
                                <Star
                                  className="size-3.5 shrink-0 fill-amber-400 text-amber-400"
                                  aria-label="основний"
                                />
                              )}
                            </span>
                            <span className="text-xs text-muted-foreground">{templateSize(t)}</span>
                          </span>
                          {active && <CircleCheck className="size-5 shrink-0 text-primary" aria-hidden="true" />}
                        </button>
                      )
                    })}
                  </div>
                </section>

                {/* Копій: − поле + — одне ціле 40px */}
                <div className="flex flex-col gap-2">
                  <Label htmlFor="print-copies">Копій</Label>
                  <div className="border border-foreground/15 bg-control/60 flex h-10 items-stretch overflow-hidden rounded-lg focus-within:ring-2 focus-within:ring-ring has-[[aria-invalid=true]]:border-destructive">
                    <Button
                      type="button"
                      variant="bare"
                      size="icon"
                      className="h-full rounded-none hover:bg-accent dark:hover:bg-white/12"
                      aria-label="Менше копій"
                      disabled={!validCopies || count <= 1}
                      onClick={() => setCount(count - 1)}
                    >
                      <Minus aria-hidden="true" />
                    </Button>
                    <Input
                      ref={copiesRef}
                      id="print-copies"
                      value={copies}
                      onChange={(event) => setCopies(event.target.value.replace(/\D/g, '').slice(0, 3))}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter') {
                          event.preventDefault()
                          print()
                        }
                      }}
                      inputMode="numeric"
                      autoComplete="off"
                      aria-invalid={validCopies ? undefined : true}
                      className="h-full flex-1 rounded-none border-0 bg-transparent text-center tabular-nums shadow-none focus-visible:ring-0 dark:bg-transparent"
                    />
                    <Button
                      type="button"
                      variant="bare"
                      size="icon"
                      className="h-full rounded-none hover:bg-accent dark:hover:bg-white/12"
                      aria-label="Більше копій"
                      disabled={validCopies && count >= MAX_COPIES}
                      onClick={() => setCount((validCopies ? count : 0) + 1)}
                    >
                      <Plus aria-hidden="true" />
                    </Button>
                  </div>
                  {!validCopies && (
                    <p className="text-sm text-destructive">Від 1 до {MAX_COPIES}</p>
                  )}
                </div>
              </div>
            </div>
          )}

          <DialogFooter>
            <Hint label="Друкувати">
            <Button type="button" className="max-sm:flex-1" disabled={busy || !validCopies} onClick={print}>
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
