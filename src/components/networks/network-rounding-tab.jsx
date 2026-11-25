import { useId, useState } from 'react'
import { AlertCircle } from 'lucide-react'

import { Alert, AlertDescription } from '@/components/ui/alert'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Segmented } from '@/components/segmented'
import { formatUah } from '@/lib/currencies'
import { roundingOf, roundPrice, saveRounding } from '@/lib/rounding'
import { ListBox, SwitchRow } from '@/components/list-box'

const STEPS = [
  { value: '0', label: 'Не заокруглювати' },
  { value: '0.1', label: 'До 10 коп.' },
  { value: '0.5', label: 'До 50 коп.' },
  { value: '1', label: 'До 1 ₴' },
  { value: '5', label: 'До 5 ₴' },
  { value: '10', label: 'До 10 ₴' },
]
const MODES = [
  { value: 'up', label: 'Вгору' },
  { value: 'nearest', label: 'До найближчого' },
  { value: 'down', label: 'Вниз' },
]
const EXAMPLE = 323.4

/**
 * «Заокруглення» (мережа, правило «Валюти»; група «Каса й оплата»): одна картка, рядки через лінію —
 * 1) «Заокруглювати готівку до 10 коп.» (перемикач; вимкнено — у кошику немає рядка «Заокруглення»);
 * 2) «Ціни в іншій валюті» — крок (список) → «Вгору / До найближчого / Вниз» → приклад «323,40 ₴ → 330,00 ₴».
 * Зберігається одразу, як і «Знижки».
 */
export function NetworkRoundingTab({ network }) {
  const id = useId()
  const rounding = roundingOf(network)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const save = async (patch) => {
    setBusy(true)
    setError('')
    try {
      await saveRounding(network.id, patch)
    } catch (err) {
      setError(err?.message || 'Не вдалося зберегти. Спробуйте ще раз.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex flex-col gap-2">
      {error && (
        <Alert variant="destructive">
          <AlertCircle aria-hidden="true" />
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      <ListBox aria-busy={busy || undefined}>
        <SwitchRow id={`${id}-cash`} label="Заокруглювати готівку до 10 коп." description="Монет 1, 2 і 5 копійок уже немає в обігу." checked={rounding.cash} disabled={busy} onChange={(cash) => save({ cash })} />

        <div className="flex flex-col gap-2 px-5 py-3">
          <div className="flex min-h-10 flex-wrap items-center justify-between gap-2">
              <Label htmlFor={`${id}-step`}>Ціни в іншій валюті</Label>
              <Select value={String(rounding.priceStep)} disabled={busy} onValueChange={(value) => save({ priceStep: Number(value) })}>
                <SelectTrigger id={`${id}-step`} className="w-full sm:w-56">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {STEPS.map((s) => (
                    <SelectItem key={s.value} value={s.value}>
                      {s.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          {rounding.priceStep > 0 && (
            <>
              <Segmented label="Як заокруглювати" options={MODES} value={rounding.priceMode} disabled={busy} onChange={(priceMode) => save({ priceMode })} />
              <p className="text-sm tabular-nums">
                <span className="text-muted-foreground">Приклад: </span>
                {formatUah(EXAMPLE)} → <span className="font-semibold">{formatUah(roundPrice(EXAMPLE, rounding))}</span>
              </p>
            </>
          )}
        </div>
      </ListBox>
    </div>
  )
}
