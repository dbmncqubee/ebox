import {
  Card,
  CardContent,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { XIcon } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

/**
 * Карточка формы входа/регистрации.
 * Край карточки → содержимое: 16px (p-4).
 * Шапка → форма → подвал: 24px (gap-4). Заголовок → подзаголовок: 6px (gap-1.5).
 */
export function AuthCard({ title, footer, onClose, closeDisabled = false, className, children }) {
  return (
    <Card className={cn('w-full gap-3 p-3', className)}>
      <CardHeader className="gap-1.5 px-0">
        {/* onClose — × праворуч у шапці, як у вікнах (власник 2026-12-10: «в шапке окна кнопку закрыть с правой стороны как везде») */}
        <div className="flex items-center justify-between gap-3">
          <CardTitle>
            <h1 className="text-xl leading-tight font-semibold tracking-tight">{title}</h1>
          </CardTitle>
          {onClose && (
            <Button type="button" variant="secondary" size="icon-sm" className="shrink-0" aria-label="Закрити" disabled={closeDisabled} onClick={onClose}>
              <XIcon aria-hidden="true" />
            </Button>
          )}
        </div>
      </CardHeader>

      <CardContent className="px-0">{children}</CardContent>

      {footer && (
        <CardFooter className="justify-center px-0 text-center text-sm text-muted-foreground">
          {footer}
        </CardFooter>
      )}
    </Card>
  )
}
