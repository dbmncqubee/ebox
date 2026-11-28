import { useId, useState } from 'react'

import { ListBox, SwitchRow } from '@/components/list-box'
import { setTillInfo, TILL_INFO_FIELDS, tillInfoOf } from '@/lib/till-info'

/**
 * «Картка товару на касі» (налаштування «Каси й термінали»): що продавець бачить, коли натискає «Про товар» біля товару
 * на касі. Назва й ціна — завжди; решта — перемикачами, діє одразу (без «Зберегти»). Власник сам бачить усе.
 */
export function TillInfoSection({ network }) {
  const id = useId()
  const saved = tillInfoOf(network)
  const [error, setError] = useState('')
  const change = async (key, value) => {
    setError('')
    try {
      await setTillInfo(network.id, key, value)
    } catch {
      setError('Не вдалося зберегти. Спробуйте ще раз.')
    }
  }
  return (
    <div className="flex flex-col gap-2">
      <ListBox>
        {TILL_INFO_FIELDS.map((f) => (
          <SwitchRow key={f.key} id={`${id}-${f.key}`} label={f.label} description={f.description} checked={saved[f.key]} onChange={(v) => change(f.key, v)} />
        ))}
      </ListBox>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  )
}
