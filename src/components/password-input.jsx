import { useState } from 'react'
import { Eye, EyeOff } from '@/components/icons'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'

/**
 * Поле пароля с кнопкой «показать/скрыть».
 * Кнопка 40×40px прижата к правому краю поля; справа у поля отступ pr-10
 * (ширина кнопки), чтобы текст не заезжал под иконку.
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
        className={cn('h-10 pr-10', className)}
        {...props}
      />
      <Button
        type="button"
        variant="bare"
        size="icon"
        className="absolute inset-y-0 right-0 text-muted-foreground hover:bg-transparent hover:text-foreground dark:hover:bg-transparent"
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
