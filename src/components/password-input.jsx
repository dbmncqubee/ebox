import { useState } from 'react'
import { Eye, EyeOff } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { FIELD_BUTTON, FIELD_BUTTON_END } from '@/components/field-button'
import { cn } from '@/lib/utils'

/**
 * Поле пароля с кнопкой «показать/скрыть».
 * Поле — як усі (36px); кнопка-«око» — кнопка в полі (components/field-button: 28×28, 4px від країв);
 * справа в поля відступ pr-10, щоб текст не заїжджав під значок.
 * Поле НОВОГО пароля (autoComplete="new-password": запрошення, реєстрація, зміна пароля) — завжди порожнє (власник 2026-12-03:
 * браузер сам вписував туди збережений пароль): доки людина не торкнулась поля (клік, Tab, клавіша), воно readOnly — таких полів
 * браузер не заповнює; з першим дотиком стає звичайним. Тому autoFocus таким полям не ставимо.
 */
export function PasswordInput({ className, onFocus, onPointerDown, onKeyDown, readOnly, ...props }) {
  const [visible, setVisible] = useState(false)
  const [guarded, setGuarded] = useState(props.autoComplete === 'new-password')
  const Icon = visible ? EyeOff : Eye
  // одразу в самому полі (не чекаючи перемальовування) — щоб перша ж клавіша вже вписалась
  const release = (event) => {
    if (!guarded) return
    if (!readOnly) event.currentTarget.readOnly = false
    setGuarded(false)
  }

  return (
    <div className="relative">
      <Input
        type={visible ? 'text' : 'password'}
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        className={cn('pr-10', className)}
        {...props}
        readOnly={readOnly || guarded}
        onFocus={(event) => {
          release(event)
          onFocus?.(event)
        }}
        onPointerDown={(event) => {
          release(event)
          onPointerDown?.(event)
        }}
        onKeyDown={(event) => {
          release(event)
          onKeyDown?.(event)
        }}
      />
      <Button
        type="button"
        variant="bare"
        size="icon"
        className={cn(FIELD_BUTTON, FIELD_BUTTON_END)}
        aria-label={visible ? 'Сховати пароль' : 'Показати пароль'}
        aria-pressed={visible}
        aria-controls={props.id}
        onClick={() => setVisible((v) => !v)}
      >
        <Icon aria-hidden="true" />
      </Button>
    </div>
  )
}
