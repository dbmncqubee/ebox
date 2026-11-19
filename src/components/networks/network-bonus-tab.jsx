import { useId, useState } from 'react'
import { AlertCircle, Loader2 } from '@/components/icons'

import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { DialogFooter } from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { AddonField, AddonInput, AddonText } from '@/components/addon-field'
import { Segmented } from '@/components/segmented'
import { BONUS_LIMITS, BONUS_TYPES, bonusProgramOf, saveBonusProgram } from '@/lib/bonuses'
import { cn } from '@/lib/utils'
import { ListBox, SwitchRow } from '@/components/list-box'

const toText = (value) => String(value).replace('.', ',')
const toNumber = (text) => Number(String(text).trim().replace(/\s/g, '').replace(',', '.'))

/**
 * «Бонуси» (власник): бонусна програма мережі, 1 бонус = 1 ₴.
 * Рамка з рядками через лінію (по боках 16px, зверху/знизу 12px, рядок від 40px):
 *   «Бонусна програма» → перемикач навпроти;
 *   (увімкнено) «Нарахування»: «Відсоток від чека / Фіксована сума» (сегменти 40px) і поле
 *     «Відсоток» (%) або «Бонусів за чек» (₴) — з sm у ряд;
 *   «Мінімальна сума чека» → перемикач навпроти; увімкнено — поле (₴) під назвою;
 *   «Максимум бонусів за чек» (лише для відсотка) → перемикач; увімкнено — поле (₴).
 * Знизу «Зберегти» праворуч (активна, коли є зміни).
 */
export function NetworkBonusTab({ network }) {
  const id = useId()
  const saved = bonusProgramOf(network)
  const initial = () => ({
    ...saved,
    percent: toText(saved.percent),
    amount: toText(saved.amount),
    minReceipt: toText(saved.minReceipt),
    maxBonus: toText(saved.maxBonus),
  })
  const [form, setForm] = useState(initial)
  const [errors, setErrors] = useState({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const set = (patch) => {
    setForm((current) => ({ ...current, ...patch }))
    setErrors((current) => {
      const next = { ...current }
      for (const key of Object.keys(patch)) delete next[key]
      return next
    })
  }

  const dirty = JSON.stringify(form) !== JSON.stringify(initial())
  const isPercent = form.type === 'percent'

  const validate = () => {
    const next = {}
    const check = (key, limits, message) => {
      const n = toNumber(form[key])
      if (!Number.isFinite(n) || n < limits.min || n > limits.max) next[key] = message
    }
    if (form.enabled) {
      if (isPercent) check('percent', BONUS_LIMITS.percent, 'Введіть відсоток від 0,01 до 100')
      else check('amount', BONUS_LIMITS.amount, 'Введіть кількість бонусів, наприклад: 10')
      if (form.minEnabled) check('minReceipt', BONUS_LIMITS.amount, 'Введіть суму, наприклад: 100')
      if (isPercent && form.maxEnabled) check('maxBonus', BONUS_LIMITS.amount, 'Введіть суму, наприклад: 50')
    }
    setErrors(next)
    return Object.keys(next).length === 0
  }

  const save = async (event) => {
    event.preventDefault()
    if (!validate()) return
    setBusy(true)
    setError('')
    try {
      const result = await saveBonusProgram(network.id, {
        ...form,
        percent: toNumber(form.percent),
        amount: toNumber(form.amount),
        minReceipt: toNumber(form.minReceipt),
        maxBonus: toNumber(form.maxBonus),
        // максимум — лише для відсотка
        maxEnabled: isPercent && form.maxEnabled,
      })
      setForm({
        ...result,
        percent: toText(result.percent),
        amount: toText(result.amount),
        minReceipt: toText(result.minReceipt),
        maxBonus: toText(result.maxBonus),
      })
    } catch (err) {
      setError(err?.message || 'Не вдалося зберегти. Спробуйте ще раз.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <form id={`${id}-form`} noValidate onSubmit={save} className="flex flex-col gap-4">
      {error && (
        <Alert variant="destructive">
          <AlertCircle aria-hidden="true" />
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      <ListBox>
        <SwitchRow
          id={`${id}-enabled`}
          label="Бонусна програма"
          checked={form.enabled}
          onChange={(enabled) => set({ enabled })}
        />

        {form.enabled && (
          <>
            {/* Нарахування: тип → значення (з sm у ряд) */}
            <div className="flex flex-col gap-4 px-4 py-3 sm:flex-row sm:items-end">
              <Segmented
                label="Нарахування"
                showLabel
                options={BONUS_TYPES}
                value={form.type}
                onChange={(type) => set({ type })}
                className="flex-1"
              />
              {isPercent ? (
                <AmountField
                  id={`${id}-percent`}
                  label="Відсоток"
                  unit="%"
                  value={form.percent}
                  error={errors.percent}
                  onChange={(percent) => set({ percent })}
                />
              ) : (
                <AmountField
                  id={`${id}-amount`}
                  label="Бонусів за чек"
                  unit="₴"
                  value={form.amount}
                  error={errors.amount}
                  onChange={(amount) => set({ amount })}
                />
              )}
            </div>

            <SwitchRow
              id={`${id}-min`}
              label="Мінімальна сума чека"
              checked={form.minEnabled}
              onChange={(minEnabled) => set({ minEnabled })}
            >
              {form.minEnabled && (
                <AmountField
                  id={`${id}-min-value`}
                  label="Нараховувати від"
                  unit="₴"
                  value={form.minReceipt}
                  error={errors.minReceipt}
                  onChange={(minReceipt) => set({ minReceipt })}
                />
              )}
            </SwitchRow>

            {isPercent && (
              <SwitchRow
                id={`${id}-max`}
                label="Максимум бонусів за чек"
                checked={form.maxEnabled}
                onChange={(maxEnabled) => set({ maxEnabled })}
              >
                {form.maxEnabled && (
                  <AmountField
                    id={`${id}-max-value`}
                    label="Не більше"
                    unit="₴"
                    value={form.maxBonus}
                    error={errors.maxBonus}
                    onChange={(maxBonus) => set({ maxBonus })}
                  />
                )}
              </SwitchRow>
            )}
          </>
        )}
      </ListBox>

      {/* нижня панель вікна (поза формою) — кнопка пов’язана з формою через form */}
      <DialogFooter>
        <Button type="submit" form={`${id}-form`} disabled={busy || !dirty}>
          {busy && <Loader2 className="animate-spin" aria-hidden="true" />}
          {busy ? 'Зберігаємо…' : 'Зберегти'}
        </Button>
      </DialogFooter>
    </form>
  )
}


/** Поле суми: підпис → поле 40px з одиницею праворуч (блок 84px) → помилка, 8px; з sm 224px. */
function AmountField({ id, label, unit, value, error, onChange }) {
  return (
    <div className="flex min-w-0 flex-col gap-2 sm:w-56">
      <Label htmlFor={id} className={cn(error && 'text-destructive')}>
        {label}
      </Label>
      <AddonField>
        <AddonInput
          id={id}
          value={value}
          inputMode="decimal"
          autoComplete="off"
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-error` : undefined}
          onChange={(event) => onChange(event.target.value)}
        />
        <AddonText>{unit}</AddonText>
      </AddonField>
      {error && (
        <p id={`${id}-error`} className="text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  )
}
