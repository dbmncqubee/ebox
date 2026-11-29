import { useEffect, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { AlertCircle, Loader2, Store } from 'lucide-react'

import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { AuthCard } from '@/components/auth/auth-card'
import { AuthLayout } from '@/components/auth/auth-layout'
import { IconBox } from '@/components/list-box'
import { useAuth } from '@/hooks/use-auth'
import { getInviteInfo, joinByInvite } from '@/lib/members'
import { networkPath, salePath } from '@/lib/routes'
import { formatShortName } from '@/lib/user-name'

/**
 * Сторінка одноразового посилання в мережу (#/join?invite=…, server/members.js; рішення власника 2026-11-29): хто кличе й у які
 * магазини → увійшли — «Приєднатися як …» (людину додано одразу); акаунта на пристрої немає — «Зареєструватися» чи «Увійти»,
 * після чого людина повертається сюди (auto=1) і її додано саме. Посилання використане чи застаріле — пояснення.
 */
export function JoinPage() {
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const token = params.get('invite') ?? ''
  const auto = params.get('auto') === '1'
  const { currentUser, accounts } = useAuth()
  const [invite, setInvite] = useState(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const tried = useRef(false)

  useEffect(() => {
    document.title = 'Запрошення — EBox'
    if (!token) {
      setError('Посилання застаріло. Попросіть власника надіслати нове.')
      return undefined
    }
    let alive = true
    getInviteInfo(token)
      .then((data) => alive && setInvite(data))
      .catch((err) => alive && setError(err?.message || 'Посилання недійсне'))
    return () => {
      alive = false
    }
  }, [token])

  const join = async () => {
    setBusy(true)
    setError('')
    try {
      const { networkId, storeId } = await joinByInvite(token)
      navigate(storeId ? salePath(networkId, storeId) : networkPath(networkId), { replace: true })
    } catch (err) {
      setError(err?.message || 'Не вдалося приєднатися. Спробуйте ще раз.')
      setBusy(false)
    }
  }

  // повернулися після входу чи реєстрації — додаємо одразу
  useEffect(() => {
    if (auto && invite && currentUser && !tried.current) {
      tried.current = true
      join()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [auto, invite, currentUser])

  const others = accounts.length > 0 ? '&add=1' : ''
  const where = invite ? [invite.network && `«${invite.network}»`, invite.stores.length ? invite.stores.join(', ') : null].filter(Boolean).join(' · ') : ''

  return (
    <AuthLayout>
      <AuthCard className="max-w-sm" title="Запрошення на роботу">
        {!invite && !error && (
          <div className="flex justify-center py-8">
            <Loader2 className="size-6 animate-spin text-muted-foreground" aria-label="Завантажуємо" />
          </div>
        )}
        {error && (
          <Alert variant="destructive">
            <AlertCircle aria-hidden="true" />
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        {invite && (
          <div className="flex flex-col gap-3">
            <div className="surface flex items-center gap-2 rounded-xl p-3">
              <IconBox tone="primary">
                <Store className="size-5" aria-hidden="true" />
              </IconBox>
              <span className="flex min-w-0 flex-col gap-1">
                <span className="text-sm font-medium">{invite.owner || 'Власник'} запрошує вас працювати</span>
                {where && <span className="text-xs text-muted-foreground">{where}</span>}
              </span>
            </div>
            <p className="text-sm text-muted-foreground">Ваш акаунт лишається вашим: власник бачитиме лише вашу роботу в своїх магазинах, а звільнення прибере тільки цю мережу.</p>
            {currentUser ? (
              <>
                <Button type="button" className="w-full" disabled={busy} onClick={join}>
                  {busy && <Loader2 className="animate-spin" aria-hidden="true" />}
                  {busy ? 'Приєднуємо…' : `Приєднатися як ${formatShortName(currentUser)}`}
                </Button>
                <Button type="button" variant="secondary" className="w-full" disabled={busy} onClick={() => navigate(`/login?invite=${encodeURIComponent(token)}${others}`)}>
                  Інший акаунт
                </Button>
              </>
            ) : (
              <>
                <Button type="button" className="w-full" onClick={() => navigate(`/register?invite=${encodeURIComponent(token)}${others}`)}>
                  Зареєструватися
                </Button>
                <Button type="button" variant="secondary" className="w-full" onClick={() => navigate(`/login?invite=${encodeURIComponent(token)}${others}`)}>
                  У мене вже є акаунт — увійти
                </Button>
              </>
            )}
          </div>
        )}
      </AuthCard>
    </AuthLayout>
  )
}
