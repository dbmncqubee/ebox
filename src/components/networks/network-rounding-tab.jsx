import { useId, useState } from 'react'
import { AlertCircle } from 'lucide-react'

import { Alert, AlertDescription } from '@/components/ui/alert'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { ChoiceCards } from '@/components/choice-cards'
import { BASE_CURRENCY, formatAmount, formatUah, kindOf, resolveRate, toUah } from '@/lib/currencies'
import { useRates } from '@/hooks/use-rates'
import { roundingOf, roundOffOf, roundPrice, saveRounding } from '@/lib/rounding'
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
const EXAMPLE = 323.44
// приклад ціни зі знижкою: 130 ₴ − 7 %
const DISCOUNT_BASE = 130
const DISCOUNT_PCT = 7
const STEP_WORD = { 0.1: 'до 10 коп.', 0.5: 'до 50 коп.', 1: 'до 1 ₴', 5: 'до 5 ₴', 10: 'до 10 ₴' }
const MODE_WORD = { up: 'вгору', nearest: 'до ближчого', down: 'вниз' }

/** Стан для зведення: «До 1 ₴, до ближчого · 323,44 ₴ → 323,00 ₴» або «Вимкнено». */
export function roundingSummary(network) {
  const r = roundingOf(network)
  if (!r.on) return 'Вимкнено'
  const step = STEP_WORD[r.step] ?? ''
  return `${step.charAt(0).toUpperCase()}${step.slice(1)}, ${MODE_WORD[r.mode] ?? ''} · ${formatUah(EXAMPLE)} → ${formatUah(roundPrice(EXAMPLE, r))}`
}

/**
 * «Заокруглення» (мережа, правило «Валюти»; група «Каса й оплата») — ОДНЕ спільне (рішення власника 2026-12-02):
 * перемикач «Заокруглювати ціни» → увімкнено: «Крок» (список) → «Вгору / До найближчого / Вниз» → приклад
 * «323,44 ₴ → 330,00 ₴» (і валютної ціни за курсом). Суму чека НЕ заокруглюємо — перемикача «Заокруглювати суму чека» немає
 * (власник 2026-12-06). Варіант D (власник 2026-12-12): «Ціна зі знижкою — теж за правилом цін» (крок цін, завжди вниз) і рядок
 * «Готівка — до 10 коп.» (закон, без перемикача).
 * Ціни — лише товарів у гривнях (і перераховані з іншої валюти); ціна в іншій валюті сама не змінюється. Зберігається одразу, як і «Знижки».
 */
export function NetworkRoundingTab({ network }) {
  const id = useId()
  const rounding = roundingOf(network)
  const rates = useRates()
  const [busy, setBusy] = useState(false)
  // приклад валютної ціни — за курсом першої валюти мережі, для якої курс відомий
  const foreign = (network.currencies ?? [])
    .filter((c) => c.code !== BASE_CURRENCY)
    .map((c) => ({ code: c.code, info: resolveRate(network.currencies, c.code, rates) }))
    .find((c) => c.info?.rate > 0)
  const foreignPrice = 12.13
  const foreignUah = foreign ? toUah(foreignPrice, foreign.info) : null
  const discounted = Math.round(DISCOUNT_BASE * (100 - DISCOUNT_PCT)) / 100
  const discountedRounded = Math.round((discounted - roundOffOf({ gross: DISCOUNT_BASE, quantity: 1, discount: DISCOUNT_BASE - discounted, rounding: { ...rounding, afterDiscount: true } })) * 100) / 100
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
      control={
        <span className="flex flex-col gap-1 text-sm tabular-nums">
          <span>
            {formatUah(EXAMPLE)} → <span className="font-semibold">{formatUah(roundPrice(EXAMPLE, rounding))}</span>
          </span>
          {foreignUah != null && (
            <span>
              {formatAmount(foreignPrice, foreign.code, kindOf(network.currencies, foreign.code))} × {String(foreign.info.rate).replace('.', ',')} = {formatUah(foreignUah)} →{' '}
              <span className="font-semibold">{formatUah(roundPrice(foreignUah, rounding))}</span>
            </span>
          )}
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
        {/* ціна зі знижкою — тим самим кроком, але завжди вниз (на користь покупця; ціна в чеку не більша, ніж на ціннику) */}
        <SwitchRow
          id={`${id}-discount`}
          label="Ціна зі знижкою — теж за правилом цін"
          description={rounding.on ? `Крок — як у цін (${STEP_WORD[rounding.step]}), завжди вниз: не більше за звичайну ціну.` : 'Спершу увімкніть заокруглення цін.'}
          checked={rounding.on && rounding.afterDiscount}
          disabled={busy || !rounding.on}
          onChange={(afterDiscount) => save({ afterDiscount })}
        >
          {rounding.on && rounding.afterDiscount && (
            <SettingRow
              label="Приклад"
              control={
                <span className="text-sm tabular-nums">
                  {formatUah(DISCOUNT_BASE)} − {DISCOUNT_PCT}% = {formatUah(discounted)} → <span className="font-semibold">{formatUah(discountedRounded)}</span>
                </span>
              }
            />
          )}
        </SwitchRow>
        {/* готівка до 10 коп. — закон (Положення НБУ про касові операції), без перемикача */}
        <SettingRow label="Готівка — до 10 коп." hint="Так вимагає закон: монет 1, 2 і 5 коп. немає. Карткою — точна сума." />
      </FormBox>
    </div>
  )
}
