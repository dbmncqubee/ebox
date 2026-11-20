import { useId, useState } from 'react'

import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { AddonField, AddonInput, AddonText } from '@/components/addon-field'
import { Segmented } from '@/components/segmented'
import { formatUah, parseDecimal } from '@/lib/currencies'
import { cn, round2 } from '@/lib/utils'
import { Pill, PillRow } from '@/components/pill'

const TYPES = [
  { value: 'percent', label: 'Відсоток' },
  { value: 'amount', label: 'Сума' },
]
const QUICK = [5, 10, 15, 20, 25, 30, 50]
const pctText = (n) => `${String(round2(n)).replace('.', ',')}%`

/**
 * Знижка на позицію або на весь чек (вікно sm:max-w-md):
 *   «Відсоток / Сума» (сегменти 40px) → поле з % або ₴ (одразу у фокусі) → швидкі «пігулки» 5 · 10 · 15 · 20…%
 *   (лише ті, що не більші за дозволене) → «Сума» · «Знижка» · «Разом» (як у кошику) і «Можна до …» →
 *   нижня панель: «Прибрати знижку» ліворуч (якщо є), «Застосувати» праворуч.
 * base — сума, від якої знижка (₴); max — скільки максимум можна (₴); current — { type, value } | null;
 * applied(entry) — скільки вийде насправді (₴; на чек — після розподілу між позиціями), за замовчуванням — як введено.
 */
export function DiscountDialog({ open, onOpenChange, title, base, max, current, applied, onApply }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="break-words">{title}</DialogTitle>
        </DialogHeader>
        {open && <DiscountForm base={base} max={max} current={current} applied={applied} onApply={onApply} onClose={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  )
}

function DiscountForm({ base, max, current, applied, onApply, onClose }) {
  const id = useId()
  const [type, setType] = useState(current?.type ?? 'percent')
  const [text, setText] = useState(current ? String(current.value).replace('.', ',') : '')
  const maxPercent = base > 0 ? Math.floor(((max / base) * 100 + 1e-9) * 100) / 100 : 0

  const number = text.trim() === '' ? 0 : parseDecimal(text.trim())
  const valid = Number.isFinite(number) && number >= 0
  const entry = valid && number > 0 ? { type, value: round2(number) } : null
  const wanted = entry ? (type === 'percent' ? round2((base * Math.min(100, entry.value)) / 100) : entry.value) : 0
  const got = entry ? round2(applied ? applied(entry) : Math.min(wanted, max)) : 0
  // швидкі відсотки: на позицію — не більші за дозволене; на чек — усі (кожна позиція — у своїх межах)
  const quickMax = applied ? 100 : maxPercent

  let problem = ''
  if (!valid) problem = type === 'percent' ? 'Введіть відсоток, наприклад: 10' : 'Введіть суму, наприклад: 50'
  else if (type === 'percent' && number > 100) problem = 'Не більше 100%'
  // відсоток на весь чек — кожній позиції в межах дозволеного (результат видно в «Знижка»); сума — не більше максимуму
  else if (wanted > max + 0.001 && !(applied && type === 'percent')) problem = `Можна максимум ${formatUah(max)}${maxPercent > 0 ? ` (${pctText(maxPercent)})` : ''}`

  const apply = (event) => {
    event.preventDefault()
    if (problem) return
    onApply(entry)
    onClose()
  }

  return (
    <>
      <form id={`${id}-form`} noValidate onSubmit={apply} className="flex flex-col gap-2">
        <Segmented
          label="Вид знижки"
          options={TYPES}
          value={type}
          onChange={(next) => {
            setType(next)
            setText('')
          }}
        />
        <div className="flex flex-col gap-2">
          <Label htmlFor={`${id}-value`} className={cn(problem && 'text-destructive')}>
            {type === 'percent' ? 'Знижка, %' : 'Знижка, ₴'}
          </Label>
          <AddonField>
            <AddonInput
              id={`${id}-value`}
              autoFocus
              value={text}
              onChange={(event) => setText(event.target.value)}
              inputMode="decimal"
              autoComplete="off"
              placeholder={type === 'percent' ? '0' : '0,00'}
              aria-invalid={problem ? true : undefined}
              aria-describedby={problem ? `${id}-error` : undefined}
              className="tabular-nums"
            />
            <AddonText>{type === 'percent' ? '%' : '₴'}</AddonText>
          </AddonField>
          {problem && (
            <p id={`${id}-error`} role="alert" className="text-sm text-destructive">
              {problem}
            </p>
          )}
        </div>
        {type === 'percent' && maxPercent > 0 && (
          <PillRow label="Швидкий вибір" wrap>
            {QUICK.filter((p) => p <= quickMax).map((p) => (
              <Pill key={p} selected={text.trim() === String(p)} onClick={() => setText(String(p))}>
                {p}%
              </Pill>
            ))}
          </PillRow>
        )}
        <div className="surface flex flex-col gap-2 rounded-[24px] px-5 py-4">
          <Row label="Сума" value={formatUah(base)} />
          <Row label="Знижка" value={got > 0 ? `−${formatUah(got)}` : formatUah(0)} accent={got > 0} />
          <Row label="Разом" value={formatUah(round2(base - got))} strong />
          <p className="text-xs text-muted-foreground tabular-nums">
            {max > 0 ? `Можна до ${formatUah(max)}${maxPercent > 0 && maxPercent < 100 ? ` (${pctText(maxPercent)})` : ''}` : 'Знижку тут дати не можна'}
          </p>
        </div>
      </form>
      <DialogFooter split>
        {current ? (
          <Button
            type="button"
            variant="secondary"
            onClick={() => {
              onApply(null)
              onClose()
            }}
          >
            Прибрати знижку
          </Button>
        ) : (
          <span />
        )}
        <Button type="submit" form={`${id}-form`} disabled={Boolean(problem) || (!entry && !current)}>
          Застосувати
        </Button>
      </DialogFooter>
    </>
  )
}

function Row({ label, value, strong = false, accent = false }) {
  return (
    <div className="flex items-center justify-between gap-2">
      <span className="text-sm text-muted-foreground">{label}</span>
      <span
        className={cn(
          'tabular-nums',
          strong ? 'text-lg font-semibold' : 'text-sm font-medium',
          accent && 'text-emerald-600 dark:text-emerald-400'
        )}
      >
        {value}
      </span>
    </div>
  )
}
