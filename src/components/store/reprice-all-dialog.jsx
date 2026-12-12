import { useId, useState } from 'react'

import { AddonField, AddonInput, AddonText } from '@/components/addon-field'
import { Segmented } from '@/components/segmented'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { formatUah } from '@/lib/currencies'
import { plural, PRODUCT_FORMS } from '@/lib/plural'
import { roundingOf, roundPrice } from '@/lib/rounding'

const HOW = [
  { value: 'pct', label: 'На %' },
  { value: 'uah', label: 'На ₴' },
  { value: 'markup', label: 'Від закупівлі' },
]

const toNumber = (text) => Number(String(text).trim().replace(/\s/g, '').replace(',', '.').replace('−', '-'))
const round2 = (v) => Math.round(v * 100) / 100

/** Ціна до …,90 / …,99 (вгору): 41,20 → 41,90; 41,95 → 42,90. */
const toEnding = (value, ending) => {
  const whole = Math.floor(value)
  const next = whole + ending
  return round2(next + 1e-9 >= value ? next : next + 1)
}

/**
 * «Змінити всім» у переоцінці (варіант A, власник 2026-12-12): нова ціна продажу всім рядкам документа разом —
 * на % від старої ціни, на ₴ або як націнка від закупівлі; заокруглення — як у мережі, без нього або до …,90 / …,99.
 * Рахуємо завжди від старої ціни (повторне «Застосувати» не накопичує зміну). Ціна в іншій валюті не заокруглюється.
 */
export function RepriceAllDialog({ open, onOpenChange, network, lines, onApply }) {
  const id = useId()
  const [how, setHow] = useState('pct')
  const [text, setText] = useState('')
  const rounding = roundingOf(network)
  const [round, setRound] = useState(rounding.on ? 'network' : 'none')
  const value = toNumber(text)
  const ok = text.trim() !== '' && Number.isFinite(value)

  /** Нова ціна рядка; null — не змінюється (немає закупівлі для «від закупівлі»). */
  const priceOf = (line) => {
    const base = line.oldPrice ?? line.salePrice
    let next
    if (how === 'markup') next = line.price > 0 ? line.price * (1 + value / 100) : null
    else if (base == null) next = null
    else next = how === 'pct' ? base * (1 + value / 100) : base + value
    if (next == null || !Number.isFinite(next)) return null
    next = Math.max(0.01, round2(next))
    if ((line.saleCurrency || 'UAH') !== 'UAH') return next
    if (round === 'network') return roundPrice(next, rounding)
    if (round === '90') return toEnding(next, 0.9)
    if (round === '99') return toEnding(next, 0.99)
    return next
  }

  const touched = ok ? lines.map((l) => [l, priceOf(l)]).filter(([, p]) => p != null) : []
  const uah = touched.filter(([l]) => (l.saleCurrency || 'UAH') === 'UAH')
  const before = uah.reduce((a, [l]) => a + (l.oldPrice ?? l.salePrice ?? 0), 0)
  const after = uah.reduce((a, [, p]) => a + p, 0)
  const skipped = ok ? lines.length - touched.length : 0

  const apply = (event) => {
    event.preventDefault()
    if (!touched.length) return
    const next = new Map(touched.map(([l, p]) => [l.productId, p]))
    onApply(lines.map((l) => (next.has(l.productId) ? { ...l, salePrice: next.get(l.productId) } : l)))
    onOpenChange(false)
  }

  const label = { pct: 'Змінити на', uah: 'Змінити на', markup: 'Націнка від закупівлі' }[how]
  const hint =
    how === 'markup'
      ? 'Товари без ціни закупівлі не зміняться'
      : 'Знизити — з мінусом: −10'

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            Змінити ціну: {plural(lines.length, PRODUCT_FORMS)}
          </DialogTitle>
          <DialogDescription className="sr-only">Нова ціна продажу всім товарам переоцінки</DialogDescription>
        </DialogHeader>
        <form id={`${id}-form`} noValidate onSubmit={apply} className="flex flex-col gap-6">
          <Segmented label="Як змінити" showLabel options={HOW} value={how} onChange={setHow} />
          <div className="flex flex-col gap-2">
            <Label htmlFor={`${id}-value`}>{label}</Label>
            <AddonField>
              <AddonInput
                id={`${id}-value`}
                value={text}
                onChange={(event) => setText(event.target.value)}
                inputMode="decimal"
                autoComplete="off"
                placeholder="0"
                autoFocus
              />
              <AddonText>{how === 'uah' ? '₴' : '%'}</AddonText>
            </AddonField>
            <p className="text-sm text-muted-foreground">{hint}</p>
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor={`${id}-round`}>Заокруглення</Label>
            <Select value={round} onValueChange={setRound}>
              <SelectTrigger id={`${id}-round`} className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent position="popper">
                {rounding.on && (
                  <SelectItem value="network">
                    Як у мережі — до {formatUah(rounding.step)}
                  </SelectItem>
                )}
                <SelectItem value="none">Без заокруглення</SelectItem>
                <SelectItem value="90">До …,90 ₴</SelectItem>
                <SelectItem value="99">До …,99 ₴</SelectItem>
              </SelectContent>
            </Select>
          </div>
          {ok && (
            <p className="text-sm text-muted-foreground tabular-nums" role="status">
              {uah.length > 0 && (
                <>
                  {plural(uah.length, PRODUCT_FORMS)}: {formatUah(round2(before))} →{' '}
                  <span className="font-medium text-foreground">{formatUah(round2(after))}</span>
                </>
              )}
              {skipped > 0 && `${uah.length > 0 ? ' · ' : ''}не зміняться: ${skipped}`}
            </p>
          )}
        </form>
        <DialogFooter>
          <Button type="submit" form={`${id}-form`} disabled={!touched.length}>
            Застосувати
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
