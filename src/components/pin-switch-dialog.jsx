import { useState } from 'react'
import { useNavigate } from 'react-router-dom'

import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { AddPersonTile, ProfileUnlock } from '@/components/profile-unlock'
import { useAuth } from '@/hooks/use-auth'
import { switchAccount } from '@/lib/auth'
import { lockEnabled } from '@/lib/lock'
import { usePinIds } from '@/lib/pin'
import { isStaff } from '@/lib/staff'
import { cn } from '@/lib/utils'

/**
 * Вікно «Перемкнути профіль» / «Хто відкриває зміну?» / «Хто продає?» (спільний комп’ютер магазину) — як екран
 * «Хто працює?» (рішення власника 2026-11-19): плитки людей 128px по центру («власник» / «працівник», поточний — «зараз»
 * зеленим) і «Інша людина» → ПІН-код у чотирьох клітинках; «Забули ПІН-код? Увійти паролем» → пароль → новий
 * ПІН (components/profile-unlock.jsx). Поточний профіль — просто закрити вікно. Профіль без ПІН-коду: на пристрої з
 * блокуванням — пароль і новий ПІН; без блокування (особистий пристрій) — одразу.
 * preselect — одразу цей профіль вибраний (перемикання з меню профілів), решта профілів теж видно.
 */
export function PinSwitchDialog({ open, onOpenChange, title, description, preselect = null, onSwitched }) {
  const { accounts, currentUser } = useAuth()
  const pinIds = usePinIds()
  // кожне відкриття — з початку (новий ключ — новий стан вибору й кроку)
  const [round, setRound] = useState(0)
  const [wasOpen, setWasOpen] = useState(open)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) setRound((r) => r + 1)
  }

  const quickIds = [currentUser?.id, ...(lockEnabled() ? [] : accounts.filter((a) => !pinIds.includes(a.id)).map((a) => a.id))].filter(Boolean)

  const navigate = useNavigate()
  const finish = (id) => {
    if (id !== currentUser?.id) switchAccount(id)
    onOpenChange(false)
    onSwitched?.(id)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {/* фокус: поле ПІН-коду / пароля, якщо вже є; інакше саме вікно — не плитка (інакше дві зелені рамки)
          і не × (інакше над ним одразу спливає «Закрити») */}
      <DialogContent
        className="sm:max-w-md"
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          const content = event.currentTarget
          const field = content.querySelector('input[inputmode="numeric"], input[type="password"]')
          ;(field ?? content).focus()
        }}
      >
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description && <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>
        <ProfileUnlock
          key={round}
          accounts={accounts}
          initialId={preselect}
          quickIds={quickIds}
          onUnlock={finish}
          subtitle={(a) => (
            <span className={cn('text-xs', a.id === currentUser?.id ? 'text-primary' : 'text-muted-foreground')}>
              {a.id === currentUser?.id ? 'зараз' : isStaff(a) ? 'працівник' : 'власник'}
            </span>
          )}
          extraTile={
            <AddPersonTile
              onClick={() => {
                onOpenChange(false)
                navigate('/login?add=1')
              }}
            />
          }
        />
      </DialogContent>
    </Dialog>
  )
}
