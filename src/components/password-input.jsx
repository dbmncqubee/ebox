import { useState } from 'react'
import { Eye, EyeOff } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'

/**
 * Поле пароля с кнопкой «показать/скрыть».
 * Поле — як усі (32px); кнопка-«око» 32×32 кругла праворуч, значок рівно по центру поля;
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
        className="absolute top-1/2 right-0 size-8 -translate-y-1/2 rounded-full text-muted-foreground hover:bg-transparent hover:text-foreground dark:hover:bg-transparent"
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
