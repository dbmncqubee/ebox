import { useId, useState } from 'react'
import { AlertCircle } from 'lucide-react'

import { Alert, AlertDescription } from '@/components/ui/alert'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { ChoiceCards } from '@/components/choice-cards'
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
  { value: 'up', label: 'Вгору', description: 'Завжди в більший бік' },
  { value: 'nearest', label: 'До ближчого', description: 'У ближчий бік, як у математиці' },
  { value: 'down', label: 'Вниз', description: 'Завжди в менший бік — на користь покупця' },
]
const EXAMPLE = 323.4
const STEP_WORD = { 0.1: 'до 10 коп.', 0.5: 'до 50 коп.', 1: 'до 1 ₴', 5: 'до 5 ₴', 10: 'до 10 ₴' }
const MODE_WORD = { up: 'вгору', nearest: 'до ближчого', down: 'вниз' }

/** Стан для зведення: «До 1 ₴, до ближчого · 323,40 ₴ → 323,00 ₴» або «Вимкнено». */
export function roundingSummary(network) {
  const r = roundingOf(network)
  if (!r.on) return 'Вимкнено'
  const step = STEP_WORD[r.step] ?? ''
  return `${step.charAt(0).toUpperCase()}${step.slice(1)}, ${MODE_WORD[r.mode] ?? ''} · ${formatUah(EXAMPLE)} → ${formatUah(roundPrice(EXAMPLE, r))}`
}

/**
 * «Заокруглення» (мережа, правило «Валюти»; група «Каса й оплата») — ОДНЕ спільне (рішення власника 2026-12-02):
 * перемикач «Заокруглювати ціни» → увімкнено: «Крок» (список) → «Вгору / До найближчого / Вниз» → приклад
 * «323,40 ₴ → 330,00 ₴». Суму чека й суму позиції зі знижкою НЕ заокруглюємо ніколи — перемикача «Заокруглювати суму чека»
 * немає (власник 2026-12-06: «эту функции удали вообще закруглять сумму в чеке никогда не закругляй»).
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

  const example = (
    <SettingRow
      label="Приклад"
      inline
      control={
        <span className="text-sm tabular-nums">
          {formatUah(EXAMPLE)} → <span className="font-semibold">{formatUah(roundPrice(EXAMPLE, rounding))}</span>
        </span>
      }
    />
  )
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
        >
          {/* «Крок» і «Куди» — в один ряд, «Приклад» — під ними у своїй половині; усе — під перемикачем з відступом */}
          {rounding.on && (
            <>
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
                  control={<ChoiceCards label="Як заокруглювати" options={MODES} value={rounding.mode} disabled={busy} onChange={(mode) => save({ mode })} />}
                />
              </FieldPair>
              {example}
            </>
          )}
        </SwitchRow>
      </FormBox>
    </div>
  )
}
