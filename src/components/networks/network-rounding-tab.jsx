import { useId, useState } from 'react'
import { AlertCircle } from 'lucide-react'

import { Alert, AlertDescription } from '@/components/ui/alert'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Segmented } from '@/components/segmented'
import { formatUah } from '@/lib/currencies'
import { roundingOf, roundPrice, saveRounding } from '@/lib/rounding'
import { FieldPair, FormBox, SettingRow, SwitchRow } from '@/components/list-box'

const STEPS = [
  { value: '0.1', label: 'До 10 коп.' },
  { value: '0.5', label: 'До 50 коп.' },
  { value: '1', label: 'До 1 ₴' },
  { value: '5', label: 'До 5 ₴' },
  { value: '10', label: 'До 10 ₴' },
]
const MODES = [
  { value: 'up', label: 'Вгору' },
  { value: 'nearest', label: 'До ближчого' },
  { value: 'down', label: 'Вниз' },
]
const EXAMPLE = 323.4

/**
 * «Заокруглення» (мережа, правило «Валюти»; група «Каса й оплата») — ОДНЕ спільне (рішення власника 2026-12-02):
 * перемикач «Заокруглювати ціни» → увімкнено: «Крок» (список) → «Вгору / До найближчого / Вниз» → приклад
 * «323,40 ₴ → 330,00 ₴» → «Заокруглювати суму чека» (власник 2026-12-05, окремо; вимкнено — сума чека як вийде, і зі знижкою).
 * Ціни — лише товарів у гривнях (і перераховані з іншої валюти); ціна в іншій валюті сама не змінюється. Зберігається одразу, як і «Знижки».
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
    <div className="flex flex-col gap-3">
      {error && (
        <Alert variant="destructive">
          <AlertCircle aria-hidden="true" />
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      <FormBox aria-busy={busy || undefined}>
        <SwitchRow
          id={`${id}-on`}
          label="Заокруглювати ціни"
          description="Ціни товарів у гривнях — і введені в ₴, і перераховані з іншої валюти за курсом. Ціна в $ чи € сама не змінюється."
          checked={rounding.on}
          disabled={busy}
          onChange={(on) => save({ on })}
        />
        {/* поля (варіант «Б», 2026-12-03): «Крок» і «Куди» — в один ряд, «Приклад» — під ними */}
        {rounding.on && (
          <FieldPair>
            <SettingRow
              label="Крок"
              htmlFor={`${id}-step`}
              control={
                <Select value={String(rounding.step)} disabled={busy} onValueChange={(value) => save({ step: Number(value) })}>
                  <SelectTrigger id={`${id}-step`} className="w-full">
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
              }
            />
            <SettingRow
              label="Куди"
              control={<Segmented label="Як заокруглювати" options={MODES} value={rounding.mode} disabled={busy} onChange={(mode) => save({ mode })} />}
            />
          </FieldPair>
        )}
        {rounding.on && (
          <SettingRow
            label="Приклад"
            inline
            control={
              <span className="text-sm tabular-nums">
                {formatUah(EXAMPLE)} → <span className="font-semibold">{formatUah(roundPrice(EXAMPLE, rounding))}</span>
              </span>
            }
          />
        )}
        {/* окремо для чека (власник 2026-12-05): лише коли ціни заокруглюються; вимкнено — сума чека як вийде, і зі знижкою */}
        {rounding.on && (
          <SwitchRow
            id={`${id}-receipt`}
            label="Заокруглювати суму чека"
            description="Сума позиції зі знижкою — за тим самим кроком, тож і весь чек. Вимкнено — сума чека як вийде, і зі знижкою теж."
            checked={rounding.receipt}
            disabled={busy}
            onChange={(receipt) => save({ receipt })}
          />
        )}
      </FormBox>
    </div>
  )
}
