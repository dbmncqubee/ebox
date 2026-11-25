import { useState } from 'react'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { AlertCircle, Building2, Loader2, Store, Warehouse } from 'lucide-react'

import { FormField } from '@/components/form-field'
import { Segmented } from '@/components/segmented'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { DialogFooter } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { networkNameSchema } from '@/lib/network-schema'
import { locationTotal, NetworkError, renameNetwork, setNetworkMode, soloOf } from '@/lib/networks'

/** «Загальні» мережі (власник): назва → «Вид» (одна точка — «Один магазин» / «Один склад» чи «Кілька точок») → «Зберегти». */
export function NetworkGeneralTab({ network, onSaved }) {
  const formId = `network-settings-${network.id}`
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting, isDirty },
  } = useForm({
    resolver: zodResolver(networkNameSchema),
    defaultValues: { name: network.name },
    mode: 'onTouched',
  })

  // вид вирішує власник, доки точка одна
  const only = locationTotal(network) === 1 ? (network.stores.length ? 'stores' : 'warehouses') : null
  const [many, setMany] = useState(!soloOf(network))
  const modeDirty = Boolean(only) && many !== !soloOf(network)

  const onSubmit = async ({ name }) => {
    try {
      if (isDirty) await renameNetwork(network.id, name)
      if (modeDirty) await setNetworkMode(network.id, many)
      onSaved?.()
    } catch (error) {
      if (error instanceof NetworkError && error.field === 'name') {
        setError('name', { type: 'server', message: error.message }, { shouldFocus: true })
      } else {
        setError('root.server', {
          type: 'server',
          message:
            error instanceof NetworkError
              ? error.message
              : 'Не вдалося зберегти зміни. Спробуйте ще раз.',
        })
      }
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <form id={formId} noValidate onSubmit={handleSubmit(onSubmit)} className="flex flex-col gap-3">
        {errors.root?.server && (
          <Alert variant="destructive">
            <AlertCircle aria-hidden="true" />
            <AlertDescription>{errors.root.server.message}</AlertDescription>
          </Alert>
        )}

        <FormField id={`${formId}-name`} label="Назва мережі" error={errors.name?.message}>
          {(fieldProps) => (
            <Input
              {...fieldProps}
              {...register('name')}
              autoComplete="off"
              maxLength={100}
            />
          )}
        </FormField>
        {only && (
          <div className="flex flex-col gap-2">
            <Segmented
              showLabel
              label="Вид"
              options={[
                { value: 'one', label: only === 'stores' ? 'Один магазин' : 'Один склад', icon: only === 'stores' ? Store : Warehouse },
                { value: 'many', label: 'Кілька точок', icon: Building2 },
              ]}
              value={many ? 'many' : 'one'}
              onChange={(value) => setMany(value === 'many')}
            />
            <p className="text-xs text-muted-foreground">
              {many ? 'З’явиться сторінка «Точки»: там додають магазини й склади, а продавці вибирають робоче місце.' : 'Без вибору точок: усе меню — одразу про цю точку.'}
            </p>
          </div>
        )}
      </form>

      <DialogFooter>
        <Button type="submit" form={formId} disabled={isSubmitting || (!isDirty && !modeDirty)}>
          {isSubmitting && <Loader2 className="animate-spin" aria-hidden="true" />}
          {isSubmitting ? 'Зберігаємо…' : 'Зберегти'}
        </Button>
      </DialogFooter>
    </div>
  )
}
