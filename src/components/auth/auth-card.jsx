import {
  Card,
  CardContent,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { cn } from '@/lib/utils'

/**
 * Карточка формы входа/регистрации.
 * Край карточки → содержимое: 16px (p-4).
 * Шапка → форма → подвал: 24px (gap-4). Заголовок → подзаголовок: 6px (gap-1.5).
 */
export function AuthCard({ title, footer, className, children }) {
  return (
    <Card className={cn('w-full gap-3 p-3', className)}>
      <CardHeader className="gap-1.5 px-0">
        <CardTitle>
          <h1 className="text-xl leading-tight font-semibold tracking-tight">{title}</h1>
        </CardTitle>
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
