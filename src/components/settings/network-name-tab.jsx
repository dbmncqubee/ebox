import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { AlertCircle, Loader2 } from '@/components/icons'

import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { DialogFooter } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { FormField } from '@/components/form-field'
import { NetworkError, renameNetwork } from '@/lib/networks'
import { networkNameSchema } from '@/lib/network-schema'

/** «Загальні» мережі: назва → «Зберегти» (лише власник). Після збереження сторінка показує нову назву (key у батька). */
export function NetworkNameTab({ network }) {
  const formId = `network-settings-${network.id}`
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting, isDirty },
  } = useForm({ resolver: zodResolver(networkNameSchema), defaultValues: { name: network.name }, mode: 'onTouched' })

  const onSubmit = async ({ name }) => {
    try {
      await renameNetwork(network.id, name)
    } catch (error) {
      if (error instanceof NetworkError && error.field === 'name') {
        setError('name', { type: 'server', message: error.message }, { shouldFocus: true })
      } else {
        setError('root.server', {
          type: 'server',
          message: error instanceof NetworkError ? error.message : 'Не вдалося зберегти зміни. Спробуйте ще раз.',
        })
      }
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <form id={formId} noValidate onSubmit={handleSubmit(onSubmit)} className="flex flex-col gap-4">
        {errors.root?.server && (
          <Alert variant="destructive">
            <AlertCircle aria-hidden="true" />
            <AlertDescription>{errors.root.server.message}</AlertDescription>
          </Alert>
        )}
        <FormField id={`${formId}-name`} label="Назва мережі" error={errors.name?.message}>
          {(fieldProps) => <Input {...fieldProps} {...register('name')} autoComplete="off" maxLength={100} />}
        </FormField>
      </form>
      <DialogFooter>
        <Button type="submit" form={formId} disabled={isSubmitting || !isDirty}>
          {isSubmitting && <Loader2 className="animate-spin" aria-hidden="true" />}
          {isSubmitting ? 'Зберігаємо…' : 'Зберегти'}
        </Button>
      </DialogFooter>
    </div>
  )
}
