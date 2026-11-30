import { Link } from 'react-router-dom'
import { Button } from '@/components/ui/button'
import { MessagePage } from '@/components/page'

/** Страница не найдена (или принадлежит другому профилю). */
export function NotFound({ title = 'Не знайдено' }) {
  return (
    <MessagePage
      title={title}
      description="Можливо, її видалили або вона належить іншому профілю."
      actions={
        <Button asChild variant="secondary">
          <Link to="/">На головну</Link>
        </Button>
      }
    />
  )
}
