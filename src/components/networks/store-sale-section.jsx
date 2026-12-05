import { useId, useState } from 'react'

import { FormBox, SwitchRow } from '@/components/list-box'
import { sellsAtZero, setSellAtZero } from '@/lib/networks'

/**
 * Сторінка магазину → «Продаж» (лише власник): «Продавати товар, якого немає (залишок 0)» (власник 2026-12-05). Перемикач діє одразу,
 * без «Зберегти». Увімкнено — каса продає товар із залишком 0, залишок лишається 0 (SYNC.md «Продаж при нулі»).
 */
export function StoreSaleSection({ network, store }) {
  const id = useId()
  const [error, setError] = useState('')
  const change = async (on) => {
    setError('')
    try {
      await setSellAtZero(network.id, store.id, on)
    } catch {
      setError('Не вдалося зберегти. Спробуйте ще раз.')
    }
  }
  return (
    <div className="flex flex-col gap-2">
      <FormBox>
        <SwitchRow
          id={`${id}-zero`}
          label="Продавати товар, якого немає (залишок 0)"
          description="Наприклад, товар ще не пройшов інвентаризацію. Продаж не зменшує залишок нижче нуля: він лишається 0."
          checked={sellsAtZero(network, store.id)}
          onChange={change}
        />
      </FormBox>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  )
}
