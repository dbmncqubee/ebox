import { useEffect, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { Loader2 } from 'lucide-react'

import { AuthCard } from '@/components/auth/auth-card'
import { AuthLayout } from '@/components/auth/auth-layout'
import { Button } from '@/components/ui/button'
import { useAuth } from '@/hooks/use-auth'
import { pairPhone, spacedCode } from '@/lib/terminal-remote'

/*
 * Посилання з QR на комп’ютері каси (#/pair/КОД, власник 2026-12-10): камера телефона відкрила EBox — підключаємо цей телефон
 * до термінала каси й ведемо на касу магазину. Без входу — пояснюємо, як підключити з каси (код один раз, 2 хв).
 */
export function PairPage() {
  const { code = '' } = useParams()
  const navigate = useNavigate()
  const { currentUser } = useAuth()
  const [state, setState] = useState(null) // null — підключаємо; { done } | { error }
  const sent = useRef(false)

  useEffect(() => {
    document.title = 'Підключити телефон — EBox'
  }, [])

  useEffect(() => {
    if (!currentUser || sent.current) return
    sent.current = true
    pairPhone(code).then(
      (done) => setState({ done }),
      (err) => setState({ error: err?.message || 'Не вдалося підключити. Потрібен інтернет.' })
    )
  }, [currentUser, code])

  const toSale = () => navigate(state?.done ? `/networks/${state.done.networkId}/stores/${state.done.storeId}/sale` : '/', { replace: true })

  if (!currentUser) {
    return (
      <AuthLayout>
        <AuthCard className="max-w-sm" title="Підключити телефон">
          <div className="flex flex-col gap-3">
            <p className="text-sm text-muted-foreground">
              Увійдіть у EBox на цьому телефоні. Потім на касі: кнопка з карткою → «Підключити до термінала» — і введіть код з екрана комп’ютера ({spacedCode(code)}) чи відскануйте QR ще раз.
            </p>
            <Button type="button" className="w-full" onClick={() => navigate('/login')}>
              Увійти
            </Button>
          </div>
        </AuthCard>
      </AuthLayout>
    )
  }

  return (
    <AuthLayout>
      <AuthCard className="max-w-sm" title={state?.done ? 'Телефон підключено' : state?.error ? 'Не вдалося підключити' : 'Підключаємо телефон…'}>
        <div className="flex flex-col gap-3">
          {!state && (
            <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin" aria-hidden="true" />
              Хвилинку…
            </p>
          )}
          {state?.done && (
            <p className="text-sm text-muted-foreground">
              Каса «{state.done.kasaName}»{state.done.storeName ? ` · ${state.done.storeName}` : ''}: сума з цього телефона тепер іде на її термінал.
            </p>
          )}
          {state?.error && (
            <p role="alert" className="text-sm text-destructive">
              {state.error}
            </p>
          )}
          {state && (
            <Button type="button" className="w-full" onClick={toSale}>
              До каси
            </Button>
          )}
        </div>
      </AuthCard>
    </AuthLayout>
  )
}
