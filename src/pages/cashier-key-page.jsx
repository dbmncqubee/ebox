import { useEffect, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { AlertCircle, CircleCheck, KeyRound, Loader2 } from 'lucide-react'

import { Alert, AlertDescription } from '@/components/ui/alert'
import { AuthCard } from '@/components/auth/auth-card'
import { AuthLayout } from '@/components/auth/auth-layout'
import { IconBox } from '@/components/list-box'
import { KepKeyForm } from '@/components/account/kep-tab'
import { cashierKeyLinkInfo, uploadByLink } from '@/lib/cashier-keys'
import { legalUrl } from '@/lib/legal-docs'

const dateTime = new Intl.DateTimeFormat('uk', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })

/**
 * Ключ касира за посиланням (#/cashier-key?token=…, server/cashier-keys.js; власник 2026-12-10: «ссылка на страницу для
 * загрузки ключа этой ссылке не обязательно иметь авторизован аккаунт»): хто просить і чий ключ → «Хто видав ключ» → файл →
 * пароль → «Додати ключ». Без входу: ключ і так ляже під акаунт цієї людини. Використане чи застаріле — пояснення.
 */
export function CashierKeyPage() {
  const [params] = useSearchParams()
  const navigate = useNavigate()
  // × — туди, звідки прийшли (вкладка «Ключ касира»); з листа — на головну
  const close = () => (window.history.state?.idx > 0 ? navigate(-1) : navigate('/', { replace: true }))
  const token = params.get('token') ?? ''
  const [request, setRequest] = useState(null)
  const [error, setError] = useState('')
  const [done, setDone] = useState(false)

  useEffect(() => {
    document.title = 'Ключ касира — EBox'
    if (!token) {
      setError('Посилання застаріло. Попросіть у власника нове.')
      return undefined
    }
    let alive = true
    cashierKeyLinkInfo(token)
      .then((data) => alive && setRequest(data))
      .catch((err) => alive && setError(err?.message || 'Посилання недійсне'))
    return () => {
      alive = false
    }
  }, [token])

  return (
    <AuthLayout width="max-w-md">
      <AuthCard className="max-w-md" title="Ключ касира" onClose={close}>
        {!request && !error && (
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
        {request && done && (
          <div className="flex flex-col gap-3">
            <div className="surface flex items-center gap-3 rounded-xl p-3">
              <IconBox tone="success">
                <CircleCheck className="size-5" aria-hidden="true" />
              </IconBox>
              <span className="flex min-w-0 flex-col gap-1">
                <span className="text-sm font-medium">Ключ додано</span>
                <span className="text-xs text-muted-foreground">Чеки будуть від вашого імені, коли власник це ввімкне, а вас зареєструють касиром у податковій.</span>
              </span>
            </div>
            <p className="text-xs text-muted-foreground">Сторінку можна закрити. Ключ і пароль не бачить ніхто — ні власник, ні працівники EBox.</p>
          </div>
        )}
        {request && !done && (
          <div className="flex flex-col gap-3">
            <div className="surface flex items-center gap-3 rounded-xl p-3">
              <IconBox tone="primary">
                <KeyRound className="size-5" aria-hidden="true" />
              </IconBox>
              <span className="flex min-w-0 flex-col gap-1">
                <span className="text-sm font-medium">{request.owner || 'Власник'} просить додати ваш ключ касира</span>
                <span className="text-xs text-muted-foreground">{[request.name, request.network && `«${request.network}»`].filter(Boolean).join(' · ')}</span>
              </span>
            </div>
            <KepKeyForm
              id="cashier-key-link"
              inline
              submitLabel="Додати ключ"
              status={`Посилання діє один раз, до ${dateTime.format(new Date(request.expiresAt))}.`}
              onSave={(form) => uploadByLink(token, form)}
              onDone={() => setDone(true)}
            />
            {/* працівник не приймав оферту — тож тут, для чого ключ і де правила (власник 2026-12-11) */}
            <p className="text-xs text-muted-foreground">
              Ключ використовується лише для підписання чеків цієї мережі від вашого імені. Видалити його можна будь-коли, а після звільнення він стирається сам.{' '}
              <a href={legalUrl('privacy')} target="_blank" rel="noreferrer" className="text-foreground underline underline-offset-4">
                Політика конфіденційності
              </a>
            </p>
          </div>
        )}
      </AuthCard>
    </AuthLayout>
  )
}
