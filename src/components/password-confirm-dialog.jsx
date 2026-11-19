import { useEffect, useId } from 'react'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { AlertCircle, Loader2 } from '@/components/icons'

import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { FormField } from '@/components/form-field'
import { PasswordInput } from '@/components/password-input'
import { AuthError } from '@/lib/auth'
import { passwordConfirmSchema } from '@/lib/validation'

/**
 * Окно подтверждения паролем (например, выход с другого устройства).
 * onConfirm(password) — async; ошибка AuthError с field 'password' показывается под полем.
 * Шапка → поле → кнопки: 24px (gap-4).
 */
export function PasswordConfirmDialog({
  open,
  onOpenChange,
  title,
  description: _description, // підказок у вікнах немає — лише назва дії
  confirmLabel,
  busyLabel,
  destructive = false,
  onConfirm,
}) {
  const formId = useId()
  const {
    register,
    handleSubmit,
    setError,
    reset,
    formState: { errors, isSubmitting },
  } = useForm({
    resolver: zodResolver(passwordConfirmSchema),
    defaultValues: { password: '' },
    mode: 'onSubmit',
  })

  // Каждое открытие — пустое поле.
  useEffect(() => {
    if (open) reset({ password: '' })
  }, [open, reset])

  const onSubmit = async ({ password }) => {
    try {
      await onConfirm(password)
      onOpenChange(false)
    } catch (error) {
      if (error instanceof AuthError && error.field === 'password') {
        setError('password', { type: 'server', message: error.message }, { shouldFocus: true })
      } else {
        setError('root.server', {
          type: 'server',
          message: error?.message || 'Не вдалося виконати дію. Спробуйте ще раз.',
        })
      }
    }
  }

  return (
    <Dialog open={open} onOpenChange={(value) => !isSubmitting && onOpenChange(value)}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>

        <form id={formId} noValidate onSubmit={handleSubmit(onSubmit)} className="flex flex-col gap-4">
          {errors.root?.server && (
            <Alert variant="destructive">
              <AlertCircle aria-hidden="true" />
              <AlertDescription>{errors.root.server.message}</AlertDescription>
            </Alert>
          )}
          <FormField id={`${formId}-password`} label="Ваш пароль" error={errors.password?.message}>
            {(fieldProps) => (
              <PasswordInput
                {...fieldProps}
                {...register('password')}
                autoComplete="current-password"
              />
            )}
          </FormField>
        </form>

        <DialogFooter>
          <Button
            type="submit"
            form={formId}
            variant={destructive ? 'destructive' : 'default'}
            disabled={isSubmitting}
          >
            {isSubmitting && <Loader2 className="animate-spin" aria-hidden="true" />}
            {isSubmitting ? busyLabel : confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
