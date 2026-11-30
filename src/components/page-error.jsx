import { RotateCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { MessagePage } from '@/components/page'

/** Замена упавшей страницы: левая панель остаётся, в контенте — сообщение и кнопки. */
export function PageError({ onRetry }) {
  return (
    <MessagePage
      title="Щось пішло не так"
      description="Не вдалося показати цю сторінку. Спробуйте ще раз або оновіть сторінку."
      actions={
        <>
          <Button type="button" variant="secondary" onClick={onRetry}>
            Спробувати ще раз
          </Button>
          <Button type="button" onClick={() => window.location.reload()}>
            <RotateCw aria-hidden="true" />
            Оновити сторінку
          </Button>
        </>
      }
    />
  )
}
