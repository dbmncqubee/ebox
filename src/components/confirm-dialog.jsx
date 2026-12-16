import { useState } from 'react'
import { Loader2 } from 'lucide-react'

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'

/**
 * Маленьке вікно підтвердження (AlertDialog) з «Скасувати» і головною дією; помилку дії показує тут же.
 * details — цифри рядками замість тексту: [[назва, значення, головне?]] (закриття зміни); description тоді лише для читачів екрана.
 */
export function ConfirmDialog({ open, onOpenChange, title, description, details = null, confirmLabel, cancelLabel = 'Скасувати', confirmVariant = 'default', onConfirm }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  // кожне відкриття — без помилки минулої спроби
  const [wasOpen, setWasOpen] = useState(open)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) setError('')
  }

  const confirm = async (event) => {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      await onConfirm()
      onOpenChange(false)
    } catch (err) {
      setError(err?.message || 'Не вдалося виконати дію. Спробуйте ще раз.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <AlertDialog open={open} onOpenChange={(value) => !busy && onOpenChange(value)}>
      <AlertDialogContent className="gap-3">
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription className={details ? 'sr-only' : undefined}>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        {details && (
          <dl className="flex flex-col gap-3 text-sm">
            {details.map(([k, v, big]) => (
              <div key={k} className={big ? 'flex items-center justify-between gap-3 border-t border-gs-line pt-3' : 'flex items-center justify-between gap-3'}>
                <dt className={big ? 'font-semibold' : 'text-muted-foreground'}>{k}</dt>
                <dd className={big ? 'text-2xl leading-none font-semibold tabular-nums' : 'font-medium tabular-nums'}>{v}</dd>
              </div>
            ))}
          </dl>
        )}
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel size="lg" disabled={busy}>
            {cancelLabel}
          </AlertDialogCancel>
          <AlertDialogAction size="lg" variant={confirmVariant} disabled={busy} onClick={confirm}>
            {busy && <Loader2 className="animate-spin" aria-hidden="true" />}
            {confirmLabel}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
