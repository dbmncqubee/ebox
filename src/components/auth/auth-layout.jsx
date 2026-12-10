import { ArrowLeft } from 'lucide-react'
import { Link } from 'react-router-dom'

import { AppLogo } from '@/components/app-logo'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

/**
 * Екран входу, реєстрації й запрошення: над карткою — логотип EBox і «← На сайт» (аудит 2026-12-04: картка стояла сама
 * на порожньому екрані, без марки й без шляху назад), нижче — картка. Ширина рядка — як у картки (max-w-sm).
 * width — та сама, що в картки (реєстрація — max-w-xl). Відступ від країв екрана — 12px, як скрізь; зовнішній шар враховує «чубчик» (safe-area).
 * У програмі для Windows цього рядка НЕМАЄ зовсім (власник 2026-12-04: «в программе не нужно показывать ебокс там где кнопки
 * вернутся»): логотип уже є в заголовку вікна, а сайту в програмі немає — лише картка.
 */
export function AuthLayout({ width = 'max-w-sm', children }) {
  const app = typeof window !== 'undefined' && Boolean(window.ebox?.desktop)
  return (
    <main className="safe-area flex min-h-dvh flex-col">
      <div className="flex flex-1 flex-col items-center justify-center gap-3 p-3">
        {!app && (
          // 13px = рамка картки 1px + її поле 12px — по внутрішньому краю картки (власник 2026-12-10: «все ровно друг под другом»): логотип над назвою, «На сайт» над ×
          <div className={cn('flex h-10 w-full items-center justify-between px-[13px]', width)}>
            <span className="flex items-center gap-2 text-base font-bold tracking-tight">
              <AppLogo className="size-7" />
              EBox
            </span>
            <Button asChild variant="ghost" className="text-muted-foreground">
              <Link to="/welcome">
                <ArrowLeft aria-hidden="true" />
                На сайт
              </Link>
            </Button>
          </div>
        )}
        {children}
      </div>
    </main>
  )
}
