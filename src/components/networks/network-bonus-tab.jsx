import { useId, useState } from 'react'
import { AlertCircle } from 'lucide-react'

import { Alert, AlertDescription } from '@/components/ui/alert'
import { AddonField, AddonInput, AddonText } from '@/components/addon-field'
import { ChoiceCards } from '@/components/choice-cards'
import { BONUS_LIMITS, BONUS_TYPES, bonusProgramOf, saveBonusProgram } from '@/lib/bonuses'
import { FormBox, SettingRow, SwitchRow } from '@/components/list-box'

const toText = (value) => String(value).replace('.', ',')
const toNumber = (text) => Number(String(text).trim().replace(/\s/g, '').replace(',', '.'))

/** Нарахування — картками з поясненням (власник 2026-12-10). */
const BONUS_CARDS = BONUS_TYPES.map((t) => ({ ...t, description: t.value === 'percent' ? 'Скільки відсотків від суми чека повертається бонусами.' : 'Однакова сума бонусів за кожен чек.' }))

/**
 * «Бонуси» (власник): бонусна програма мережі, 1 бонус = 1 ₴.
 * Рамка з рядками через лінію (по боках 16px, зверху/знизу 12px, рядок від 40px):
 *   «Бонусна програма» → перемикач навпроти;
 *   (увімкнено) «Нарахування»: «Відсоток від чека / Фіксована сума» (сегменти 40px) і поле
 *     «Відсоток» (%) або «Бонусів за чек» (₴) — з sm у ряд;
 *   «Мінімальна сума чека» → перемикач навпроти; увімкнено — поле (₴) під назвою;
 *   «Максимум бонусів за чек» (лише для відсотка) → перемикач; увімкнено — поле (₴).
 * Кнопки «Зберегти» немає: перемикач і вид — одразу, число — коли вийшли з поля (Enter).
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
    const next = { ...form, ...patch }
    setForm(next)
    setErrors((current) => {
      const next = { ...current }
      for (const key of Object.keys(patch)) delete next[key]
      return next
    })
    return next
  }

  const isPercent = form.type === 'percent'

  const validate = (form) => {
    const isPercent = form.type === 'percent'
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

  // перемикач чи вид — одразу; число — коли вийшли з поля
  const save = async (form) => {
    if (!validate(form) || JSON.stringify(form) === JSON.stringify(initial())) return
    const isPercent = form.type === 'percent'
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
    <div className="flex flex-col gap-3">
      {error && (
        <Alert variant="destructive">
          <AlertCircle aria-hidden="true" />
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      <FormBox>
        <SwitchRow
          id={`${id}-enabled`}
          label="Бонусна програма"
          checked={form.enabled}
          disabled={busy}
          onChange={(enabled) => save(set({ enabled }))}
        >
        {form.enabled && (
          <>
            {/* усе про програму — під перемикачем з відступом 28px; назва над полем (A1, 2026-12-09) */}
            <SettingRow
              label="Нарахування"
              control={<ChoiceCards label="Нарахування" options={BONUS_CARDS} value={form.type} onChange={(type) => save(set({ type }))} disabled={busy} />}
            />
            {isPercent ? (
                <AmountField
                  id={`${id}-percent`}
                  label="Відсоток"
                  unit="%"
                  value={form.percent}
                  error={errors.percent}
                  onChange={(percent) => set({ percent })}
                  onDone={() => save(form)}
                />
              ) : (
                <AmountField
                  id={`${id}-amount`}
                  label="Бонусів за чек"
                  unit="₴"
                  value={form.amount}
                  error={errors.amount}
                  onChange={(amount) => set({ amount })}
                  onDone={() => save(form)}
                />
              )}

            <SwitchRow
              id={`${id}-min`}
              label="Мінімальна сума чека"
              checked={form.minEnabled}
              description="За менший чек бонусів не буде."
              disabled={busy}
              onChange={(minEnabled) => save(set({ minEnabled }))}
            >
              {form.minEnabled && (
                <AmountField
                  id={`${id}-min-value`}
                  label="Нараховувати від"
                  unit="₴"
                  value={form.minReceipt}
                  error={errors.minReceipt}
                  onChange={(minReceipt) => set({ minReceipt })}
                  onDone={() => save(form)}
                />
              )}
            </SwitchRow>

            {isPercent && (
              <SwitchRow
                id={`${id}-max`}
                label="Максимум бонусів за чек"
                checked={form.maxEnabled}
                description="Більше за один чек не нарахуємо."
                disabled={busy}
                onChange={(maxEnabled) => save(set({ maxEnabled }))}
              >
                {form.maxEnabled && (
                  <AmountField
                    id={`${id}-max-value`}
                    label="Не більше"
                    unit="₴"
                    value={form.maxBonus}
                    error={errors.maxBonus}
                    onChange={(maxBonus) => set({ maxBonus })}
                    onDone={() => save(form)}
                  />
                )}
              </SwitchRow>
            )}
          </>
        )}
        </SwitchRow>
      </FormBox>

    </div>
  )
}


/** Поле суми: назва над полем 40px з одиницею праворуч (224px) → помилка, 8px. */
function AmountField({ id, label, unit, value, error, onChange, onDone }) {
  return (
    <SettingRow
      label={label}
      htmlFor={id}
      inline
      control={
    <div className="flex w-56 min-w-0 flex-col gap-2">
      <AddonField>
        <AddonInput
          id={id}
          value={value}
          inputMode="decimal"
          autoComplete="off"
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-error` : undefined}
          onChange={(event) => onChange(event.target.value)}
          onBlur={onDone}
          onKeyDown={(event) => event.key === 'Enter' && event.currentTarget.blur()}
        />
        <AddonText>{unit}</AddonText>
      </AddonField>
      {error && (
        <p id={`${id}-error`} className="text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
      }
    />
  )
}
