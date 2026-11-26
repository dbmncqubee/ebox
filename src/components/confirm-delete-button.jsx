import { useId, useState } from 'react'
import { Archive, Loader2, Trash2 } from 'lucide-react'

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog'
import { Hint, Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { cn } from '@/lib/utils'

/**
 * Кнопка удаления с подтверждением (сеть, магазин, склад, участник).
 * onDelete — async-удаление; пока идёт, окно не закрывается и кнопка показывает «Видаляємо…».
 * onDeleted — после успеха (например, закрыть окно настроек).
 * confirmText — если задан, «Видалити» активна только после ввода этого текста
 *   (полное название сети / магазина / склада) — защита от случайного удаления.
 * onArchive — якщо задано, у вікні вибір: «В архів» (за замовчуванням, без вводу назви; archiveHint —
 *   що станеться) або «Видалити назавжди» (description, confirmText). Варіант: край → вміст 16px (p-4),
 *   іконка → текст 8px (як у кнопці), назва → опис 6px; варіант → варіант 4px (gap-1, як кнопки списком).
 */
export function ConfirmDeleteButton({
  label,
  title,
  description,
  errorMessage,
  onDelete,
  onDeleted,
  className,
  confirmText,
  // Компактная кнопка-иконка 40×40px (например, в строке списка); label — её aria-label.
  iconOnly = false,
  // 'panel' — як пункт лівої панелі вікна («пігулка» 32px, як SidebarMenuButton shadcn), але червона;
  // з iconOnly: 'panelIcon' — як кнопки-іконки нижньої панелі правої панелі (рамка, підказка)
  look = 'outline',
  icon: Icon = Trash2,
  confirmLabel = 'Видалити',
  busyLabel = 'Видаляємо…',
  // Керування ззовні: вікно підтвердження можна відкрити не лише кнопкою
  // (наприклад, пунктом «Видалити…» у списку вкладок на телефоні — див. SettingsLayout)
  open: openProp,
  onOpenChange: onOpenChangeProp,
  onArchive,
  archiveHint,
  // без кнопки: вікно відкривають ззовні (open/onOpenChange) — наприклад, пунктом меню «⋯»
  trigger = true,
}) {
  const [innerOpen, setInnerOpen] = useState(false)
  const controlled = openProp !== undefined
  const open = controlled ? openProp : innerOpen
  const [deleting, setDeleting] = useState(false)
  const [error, setError] = useState('')
  const [typed, setTyped] = useState('')
  const [mode, setMode] = useState('archive')
  const archiving = Boolean(onArchive) && mode === 'archive'
  const inputId = useId()
  const hintId = useId()

  // каждое открытие — пустое поле и без старой ошибки (как бы его ни открыли)
  const [wasOpen, setWasOpen] = useState(open)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) {
      setTyped('')
      setError('')
      setMode('archive')
    }
  }

  const needsTyping = Boolean(confirmText) && !archiving
  const confirmed = !needsTyping || typed.trim() === confirmText.trim()

  const setOpen = (value) => (controlled ? onOpenChangeProp?.(value) : setInnerOpen(value))
  const onOpenChange = (value) => {
    if (deleting) return
    setOpen(value)
  }

  const onConfirm = async (event) => {
    event?.preventDefault() // не закрываем окно, пока идёт удаление
    if (!confirmed || deleting) return
    setDeleting(true)
    setError('')
    try {
      await (archiving ? onArchive() : onDelete())
      setOpen(false)
      onDeleted?.()
    } catch (err) {
      // причина від сервісу (наприклад, «валюта використовується») — як є, інакше загальна
      const known = err?.code && err.code !== 'UNKNOWN' && err.code !== 'STORAGE_UNAVAILABLE'
      setError(known ? err.message : (errorMessage ?? 'Не вдалося видалити. Спробуйте ще раз.'))
    } finally {
      setDeleting(false)
    }
  }

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      {!trigger ? null : iconOnly && look === 'panelIcon' ? (
        // як інші кнопки-іконки нижньої панелі (PanelIconButton): рамка, 40×40px, назва — підказкою;
        // іконка червона — одразу зрозуміло, що це видалення
        <Tooltip>
          <TooltipTrigger asChild>
            <AlertDialogTrigger asChild>
              <Button
                type="button"
                variant="secondary"
                size="icon"
                aria-label={label}
                className={cn('text-destructive hover:bg-destructive/10 hover:text-destructive dark:hover:bg-destructive/20', className)}
              >
                <Icon aria-hidden="true" />
              </Button>
            </AlertDialogTrigger>
          </TooltipTrigger>
          <TooltipContent>{label}</TooltipContent>
        </Tooltip>
      ) : (
      <AlertDialogTrigger asChild>
        {iconOnly ? (
          <Hint label={label}>
          <Button
            type="button"
            variant="secondary"
            size="icon"
            aria-label={label}
            className={cn('text-muted-foreground hover:text-destructive', className)}
          >
            <Icon aria-hidden="true" />
          </Button>
          </Hint>
        ) : look === 'panel' ? (
          <Button
            type="button"
            variant="bare"
            className={cn(
              'h-8 w-full justify-start gap-2 rounded-2xl px-2.5 text-sm font-normal text-destructive hover:bg-destructive/10 hover:text-destructive focus-visible:bg-destructive/10 has-[>svg]:px-2.5 dark:hover:bg-destructive/20 [&_svg]:size-4',
              className
            )}
          >
            <Icon aria-hidden="true" />
            {label}
          </Button>
        ) : (
          <Button type="button" variant="danger" className={className}>
            <Icon aria-hidden="true" />
            {label}
          </Button>
        )}
      </AlertDialogTrigger>
      )}

      <AlertDialogContent className="gap-2">
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{onArchive ? 'Оберіть, що зробити:' : description}</AlertDialogDescription>
        </AlertDialogHeader>

        {onArchive && (
          <div role="radiogroup" aria-label="Що зробити" className="flex flex-col gap-1">
            {[
              { value: 'archive', icon: Archive, title: 'В архів', text: archiveHint },
              { value: 'delete', icon: Trash2, title: 'Видалити назавжди', text: description },
            ].map((option) => (
              <button
                key={option.value}
                type="button"
                role="radio"
                aria-checked={mode === option.value}
                disabled={deleting}
                onClick={() => {
                  setMode(option.value)
                  setError('')
                }}
                className={cn(
                  'flex items-start gap-2 surface rounded-[24px] px-5 py-4 text-left outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring',
                  mode === option.value && (option.value === 'delete' ? 'border-destructive bg-destructive/5' : 'border-primary bg-primary/5')
                )}
              >
                <option.icon
                  className={cn('mt-0.5 size-4 shrink-0', option.value === 'delete' ? 'text-destructive' : 'text-muted-foreground')}
                  aria-hidden="true"
                />
                <span className="flex min-w-0 flex-col gap-1.5">
                  <span className="text-sm font-medium">{option.title}</span>
                  <span className="text-sm text-muted-foreground">{option.text}</span>
                </span>
              </button>
            ))}
          </div>
        )}

        {/* Подпись → поле → подсказка: 8px (gap-2) */}
        {needsTyping && (
          <form
            noValidate
            className="flex flex-col gap-2"
            onSubmit={(event) => {
              event.preventDefault()
              onConfirm()
            }}
          >
            <Label htmlFor={inputId} className="flex-wrap leading-normal">
              Щоб підтвердити, введіть повну назву:
              <span className="font-semibold break-all text-foreground">{confirmText}</span>
            </Label>
            <Input
              id={inputId}
              value={typed}
              onChange={(event) => setTyped(event.target.value)}
              className="h-10"
              autoComplete="off"
              autoCorrect="off"
              spellCheck={false}
              aria-describedby={hintId}
              aria-invalid={typed.length > 0 && !confirmed ? true : undefined}
              disabled={deleting}
            />
            <p id={hintId} className="text-sm text-muted-foreground">
              Назва має збігатися повністю, з урахуванням великих і малих літер.
            </p>
          </form>
        )}

        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}

        <AlertDialogFooter>
          <AlertDialogCancel size="lg" disabled={deleting}>
            Скасувати
          </AlertDialogCancel>
          <AlertDialogAction
            variant={archiving ? 'default' : 'destructive'}
            size="lg"
            disabled={deleting || !confirmed}
            onClick={onConfirm}
          >
            {deleting && <Loader2 className="animate-spin" aria-hidden="true" />}
            {archiving ? (deleting ? 'Переносимо…' : 'В архів') : deleting ? busyLabel : confirmLabel}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
