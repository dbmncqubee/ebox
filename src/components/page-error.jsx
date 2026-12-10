import { RotateCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { MessagePage } from '@/components/page'

/**
 * Замена упавшей страницы: левая панель остаётся, в контенте — сообщение и одна кнопка «Оновити сторінку»
 * (власник 2026-12-10: «попробовать ещё раз удали отовсюда, только кнопку оставь обновить страницу»).
 */
export function PageError() {
  return (
    <MessagePage
      title="Щось пішло не так"
      description="Не вдалося показати цю сторінку. Оновіть її, щоб продовжити роботу."
      actions={
        <Button type="button" onClick={() => window.location.reload()}>
          <RotateCw aria-hidden="true" />
          Оновити сторінку
        </Button>
      }
    />
  )
}
