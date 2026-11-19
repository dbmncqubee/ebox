import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'

import { AddPersonTile, ProfileUnlock } from '@/components/profile-unlock'
import { useAuth } from '@/hooks/use-auth'
import { switchAccount } from '@/lib/auth'
import { unlockDevice, useLock } from '@/lib/lock'
import { isStaff } from '@/lib/staff'

const clockFormat = new Intl.DateTimeFormat('uk-UA', { hour: '2-digit', minute: '2-digit' })
const dateFormat = new Intl.DateTimeFormat('uk-UA', { weekday: 'long', day: 'numeric', month: 'long' })

/**
 * Екран «Хто працює?» (lib/lock): поки пристрій заблоковано, програма показує ЛИШЕ його (AppLayout).
 * По центру — годинник 48px і дата (логотипа немає) → «Хто працює?» → плитки людей цього пристрою по центру («власник» /
 * «працівник») і «Інша людина» (вхід паролем, профіль додається) → ПІН-код у чотирьох клітинках
 * (components/profile-unlock.jsx); без ПІН-коду або «Забули ПІН-код? Увійти паролем» — пароль, потім новий ПІН.
 */
export function LockScreen() {
  const { locked } = useLock()
  if (!locked) return null
  return <LockScreenBody />
}

function useClock() {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 10000)
    return () => clearInterval(timer)
  }, [])
  return now
}

/** Годинник 48px і дата під ним — над заголовком екрана «Хто працює?» і вікна «Перемкнути профіль». */
export function LockClock() {
  const now = useClock()
  return (
    <div className="flex flex-col items-center gap-1">
      <span className="text-5xl font-semibold tabular-nums">{clockFormat.format(now)}</span>
      <span className="text-sm text-muted-foreground first-letter:uppercase">{dateFormat.format(now)}</span>
    </div>
  )
}

function LockScreenBody() {
  const navigate = useNavigate()
  const { accounts, currentUser } = useAuth()

  const open = (id) => {
    switchAccount(id)
    unlockDevice()
    navigate('/', { replace: true })
  }

  return (
    <div role="dialog" aria-modal="true" aria-labelledby="lock-title" className="fixed inset-0 z-50 overflow-y-auto bg-background">
      {/* м’яке розмите світло, як позаду всієї програми (index.css .ambient-light; рішення власника 2026-11-19) */}
      <div aria-hidden="true" className="ambient-light" />
      <div className="mx-auto flex min-h-full w-full max-w-2xl flex-col gap-2 p-2">
        <div className="flex flex-1 flex-col items-center justify-center gap-2 pb-8">
          {/* годинник по центру над заголовком (рішення власника) */}
          <LockClock />
          <h1 id="lock-title" className="text-xl font-semibold">
            Хто працює?
          </h1>
          <ProfileUnlock
            accounts={accounts}
            initialId={currentUser?.id ?? accounts[0]?.id ?? null}
            onUnlock={open}
            subtitle={(a) => <span className="text-xs text-muted-foreground">{isStaff(a) ? 'працівник' : 'власник'}</span>}
            extraTile={<AddPersonTile onClick={() => navigate('/login?add=1')} />}
          />
        </div>
      </div>
    </div>
  )
}
