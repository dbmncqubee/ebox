import { useState } from 'react'
import { Building2, Store, Warehouse } from 'lucide-react'

import { FormField } from '@/components/form-field'
import { Segmented } from '@/components/segmented'
import { Input } from '@/components/ui/input'
import { networkNameSchema } from '@/lib/network-schema'
import { locationTotal, renameNetwork, setNetworkMode, soloOf } from '@/lib/networks'

/**
 * «Назва мережі» (власник): назва (зберігається, щойно вийшли з поля чи натиснули Enter) і, доки точка одна, «Скільки у вас точок»
 * («Один магазин» / «Один склад» чи «Кілька точок» — одразу). Кнопки «Зберегти» немає, як і в інших налаштуваннях.
 */
export function NetworkGeneralTab({ network }) {
  const [name, setName] = useState(network.name)
  // перейменували на іншому пристрої — показуємо нову назву
  const [was, setWas] = useState(network.name)
  if (was !== network.name) {
    setWas(network.name)
    setName(network.name)
  }
  const [error, setError] = useState('')
  const [modeError, setModeError] = useState('')
  const [busy, setBusy] = useState(false)

  // вид вирішує власник, доки точка одна
  const only = locationTotal(network) === 1 ? (network.stores.length ? 'stores' : 'warehouses') : null
  const many = !soloOf(network)

  const saveName = async () => {
    const parsed = networkNameSchema.safeParse({ name })
    if (!parsed.success) return setError(parsed.error.issues[0]?.message ?? 'Перевірте назву')
    setError('')
    setName(parsed.data.name)
    if (parsed.data.name === network.name) return
    try {
      await renameNetwork(network.id, parsed.data.name)
    } catch (err) {
      setError(err?.message || 'Не вдалося зберегти. Спробуйте ще раз.')
    }
  }
  const saveMode = async (next) => {
    setBusy(true)
    setModeError('')
    try {
      await setNetworkMode(network.id, next)
    } catch (err) {
      setModeError(err?.message || 'Не вдалося зберегти. Спробуйте ще раз.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <FormField id={`network-name-${network.id}`} label="Назва" error={error}>
        {(fieldProps) => (
          <Input
            {...fieldProps}
            value={name}
            autoComplete="off"
            maxLength={100}
            onChange={(e) => {
              setName(e.target.value)
              setError('')
            }}
            onBlur={saveName}
            onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
          />
        )}
      </FormField>
      {only && (
        <div className="flex flex-col gap-2">
          <Segmented
            showLabel
            label="Скільки у вас точок"
            disabled={busy}
            options={[
              { value: 'one', label: only === 'stores' ? 'Один магазин' : 'Один склад', icon: only === 'stores' ? Store : Warehouse },
              { value: 'many', label: 'Кілька точок', icon: Building2 },
            ]}
            value={many ? 'many' : 'one'}
            onChange={(value) => saveMode(value === 'many')}
          />
          <p className="text-xs text-muted-foreground">
            {many
              ? 'Магазинів чи складів кілька: додайте їх у «Магазинах і складах», а продавець вибирає, де працює сьогодні.'
              : `Меню одразу про цей ${only === 'stores' ? 'магазин' : 'склад'}, вибирати нічого не треба.`}
          </p>
          {modeError && (
            <p role="alert" className="text-sm text-destructive">
              {modeError}
            </p>
          )}
        </div>
      )}
    </div>
  )
}
