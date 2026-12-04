import { useEffect, useState } from 'react'
import { Minus, Power } from 'lucide-react'

import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'

/**
 * Програма для Windows: натиснули хрестик вікна, а в «Система» вибрано «Питати» →
 * «Закрити EBox?»: перемикач перемикач «Запам’ятати вибір» → «Скасувати» / «Згорнути в трей» / «Закрити програму»
 * (червона). Запам’ятали — більше не питаємо (змінити — «Налаштування» → «Система»).
 */
export function CloseAskDialog() {
  const [open, setOpen] = useState(false)
  const [remember, setRemember] = useState(false)

  useEffect(() => {
    const off = window.ebox?.window?.onAskClose?.(() => {
      setRemember(false)
      setOpen(true)
    })
    return () => off?.()
  }, [])

  const choose = (action) => {
    setOpen(false)
    window.ebox?.window?.closeChoice?.({ action, remember })
  }

  if (!window.ebox?.window?.onAskClose) return null
  return (
    <AlertDialog open={open} onOpenChange={setOpen}>
      {/* шириною рівно під три кнопки в ряд (w-fit: вікно стоїть полями inset-0 + m-auto, тож w-auto розтягувало його на весь екран —
        власник 2026-12-04); край → вміст 16px з усіх боків, між усім 16px;
        на телефоні кнопки одна під одною на всю ширину */}
      <AlertDialogContent className="gap-3 sm:w-fit data-[size=default]:sm:max-w-[calc(100%-2rem)]">
        <AlertDialogHeader>
          <AlertDialogTitle>Закрити EBox?</AlertDialogTitle>
          <AlertDialogDescription>У треї програма працює далі — каса на зв’язку.</AlertDialogDescription>
        </AlertDialogHeader>
        <div className="flex min-h-9 items-center gap-3">
          <Switch id="close-remember" checked={remember} onCheckedChange={setRemember} />
          <Label htmlFor="close-remember" className="cursor-pointer font-normal">
            Запам’ятати вибір
          </Label>
        </div>
        <AlertDialogFooter>
          <AlertDialogCancel size="lg">Скасувати</AlertDialogCancel>
          <Button type="button" variant="secondary" onClick={() => choose('tray')}>
            <Minus aria-hidden="true" />
            Згорнути в трей
          </Button>
          <Button type="button" variant="destructive" onClick={() => choose('quit')}>
            <Power aria-hidden="true" />
            Закрити програму
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
