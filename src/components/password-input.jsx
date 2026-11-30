import { useState } from 'react'
import { Eye, EyeOff } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { FIELD_BUTTON, FIELD_BUTTON_END } from '@/components/field-button'
import { cn } from '@/lib/utils'

/**
 * Поле пароля с кнопкой «показать/скрыть».
 * Поле — як усі (36px); кнопка-«око» — кнопка в полі (components/field-button: 28×28, 4px від країв);
 * справа в поля відступ pr-9, щоб текст не заїжджав під значок.
 */
export function PasswordInput({ className, ...props }) {
  const [visible, setVisible] = useState(false)
  const Icon = visible ? EyeOff : Eye

  return (
    <div className="relative">
      <Input
        type={visible ? 'text' : 'password'}
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        className={cn('pr-9', className)}
        {...props}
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
