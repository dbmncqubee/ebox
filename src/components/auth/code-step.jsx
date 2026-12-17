import { useEffect } from 'react'
import { useNavigate } from 'react-router-dom'

import { AuthCard } from '@/components/auth/auth-card'
import { AuthLayout } from '@/components/auth/auth-layout'
import { CODE_TEXT, EmailCodeForm } from '@/components/auth/email-code-form'
import { resendEmailCode, verifyEmailCode } from '@/lib/auth'

/** Кнопка-посилання (як TextLink, але дія на сторінці). */
export function LinkButton({ children, ...props }) {
  return (
    <button
      type="button"
      className="rounded-sm font-medium text-foreground underline underline-offset-4 outline-none hover:text-primary/80 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gs-blue"
      {...props}
    >
      {children}
    </button>
  )
}

/**
 * Крок «код з листа» після реєстрації чи входу з нового пристрою (власник 2026-12-08; макет code-a): та сама картка, що й вхід,
 * 6 клітинок; правильний код — вхід і на головну. onBack — назад до форми (пошта з помилкою / інший акаунт); onClose — × у картці, коли додають профіль.
 */
export function CodeStep({ challenge, onBack, onClose }) {
  const navigate = useNavigate()
  const text = CODE_TEXT[challenge.purpose] ?? CODE_TEXT.login
  useEffect(() => {
    document.title = `${text.title} — EBox`
  }, [text.title])
  return (
    <AuthLayout>
      <AuthCard
        onClose={onClose}
        className="max-w-sm"
        title={text.title}
        footer={
          challenge.purpose === 'activate' ? (
            <p>
              Помилились у пошті? <LinkButton onClick={onBack}>Змінити</LinkButton>
            </p>
          ) : (
            <p>
              <LinkButton onClick={onBack}>Увійти в інший акаунт</LinkButton>
            </p>
          )
        }
      >
        <EmailCodeForm
          key={challenge.ticket}
          challenge={challenge}
          lead={text.lead}
          onVerify={async (code) => {
            await verifyEmailCode(challenge.ticket, code)
            navigate('/', { replace: true })
          }}
          onResend={() => resendEmailCode(challenge.ticket)}
        />
      </AuthCard>
    </AuthLayout>
  )
}
