import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Check, ChevronsUpDown, LogOut, UserPlus } from 'lucide-react'

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { UserAvatar } from '@/components/user-avatar'
import { useAuth } from '@/hooks/use-auth'
import { cn } from '@/lib/utils'
import { logout, switchAccount } from '@/lib/auth'
import { formatShortName } from '@/lib/user-name'
import { PinSwitchDialog } from '@/components/pin-switch-dialog'
import { hasPin } from '@/lib/pin'
import { lockEnabled } from '@/lib/lock'
import { CountBadge } from '@/components/count-badge'
import { useAccessRequestCounts } from '@/lib/staff'

/** Підпис профілю: «Шевченко Т. Г.» → пошта; працівник — «працює на ФОП …» (у кількох власників — кілька профілів). */
function ProfileInfo({ user, requests = 0 }) {
  // є запити працівників — замість пошти «Запит від працівника» (видно й на неактивному профілі власника)
  const sub = requests > 0 ? (requests === 1 ? 'Запит від працівника' : `Запити від працівників: ${requests}`) : user.kind === 'staff' ? (user.employer?.label ? `працює на ${user.employer.label}` : 'працівник') : user.email
  return (
    <div className="grid min-w-0 flex-1 gap-1 text-left text-sm leading-tight">
      <span className="truncate font-medium">{formatShortName(user)}</span>
      <span className="truncate text-xs text-muted-foreground">{sub}</span>
    </div>
  )
}

/**
 * Кнопка профиля внизу боковой панели и меню:
 *  1) все добавленные профили (нажатие — переключиться); у каждого — число его
 *     ожидающих запрошень, даже если сейчас активен другой профиль;
 *  2) «Додати профіль»;
 *  3) «Вийти з профілю» — выход только из активного профиля.
 * На кнопке профиля — красная точка, если хоть у одного профиля есть запрошення.
 */
export function ProfileMenu({ compact = false, role = '', onNavigate }) {
  const navigate = useNavigate()
  const { accounts, currentUser } = useAuth()
  const [pinFor, setPinFor] = useState(null)
  // запити працівників «дозвольте працювати» до кожного профілю власника (на спільному комп’ютері — і коли активний інший профіль)
  const requestCounts = useAccessRequestCounts()
  const totalRequests = accounts.reduce((sum, a) => sum + (requestCounts[a.id] ?? 0), 0)

  if (!currentUser) return null

  const closeMobilePanel = () => onNavigate?.()

  const onSwitch = (id) => {
    // вибрали іншого учасника: є ПІН-код або пристрій з блокуванням — вікно з усіма профілями, він уже вибраний → ПІН-код; інакше одразу
    if (id !== currentUser.id && (hasPin(id) || lockEnabled())) {
      setPinFor(id)
      return
    }
    if (id !== currentUser.id) switchAccount(id)
    closeMobilePanel()
    // у профиля есть запрошення — сразу показываем их (страница «Торгові мережі»)
  }

  const onAddProfile = () => {
    closeMobilePanel()
    navigate('/login?add=1')
  }

  const onLogout = async () => {
    closeMobilePanel()
    const next = await logout()
    // остался другой профиль — продолжаем работу в нём; иначе страница входа
    navigate(next ? '/' : '/login', { replace: true })
  }

  return (
      <>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              className={cn(
                'flex min-w-0 items-center text-left outline-none transition-colors hover:bg-(--btn-bg) focus-visible:ring-2 focus-visible:ring-ring data-[state=open]:bg-(--btn-bg-hover) data-[state=open]:shadow-(--lift)',
                // як перемикач місця вгорі панелі: блок 14px, поле 8px, підсвітка при наведенні й відкритому меню
                // role (ліва панель «А», 2026-11-25) — аватар 32px, ім’я і хто це: «Власник» / «Працівник»
                compact ? 'size-12 shrink-0 justify-center gap-2 rounded-full' : role ? 'h-11 flex-1 gap-2 rounded-md px-1.5 text-sm' : 'flex-1 gap-2 rounded-full p-2'
              )}
              aria-label={`Профіль ${formatShortName(currentUser)} — відкрити меню профілів`}
            >
              <span className="relative shrink-0">
                <UserAvatar user={currentUser} className={role ? 'size-8' : 'size-9'} fallbackClassName={role ? 'text-xs' : undefined} />
                {/* запити працівників — червоний лічильник на аватарі (у вузькій панелі — крапка) */}
                <CountBadge count={totalRequests} dot={Boolean(compact || role)} className={compact || role ? undefined : 'absolute -top-1.5 -right-1.5 h-4.5 min-w-4.5 px-1 text-2xs'} />
              </span>
              {!compact &&
                (role ? (
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate font-medium">{formatShortName(currentUser)}</span>
                    <span className="truncate text-xs text-muted-foreground">{role}</span>
                  </span>
                ) : (
                  <ProfileInfo user={currentUser} requests={requestCounts[currentUser.id] ?? 0} />
                ))}
              {!compact && !role && <ChevronsUpDown className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />}
            </button>
          </DropdownMenuTrigger>

          <DropdownMenuContent
            // ширина — как у кнопки профиля; в компактной панели кнопка 40px — тогда не уже 256px
            className="w-64"
            // кнопка внизу панелі — список угору (немає місця — вниз); вузька панель — праворуч
            side={compact ? 'right' : 'top'}
            align={compact ? 'end' : 'start'}
            avoidCollisions
          >
            <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">
              Профілі
            </DropdownMenuLabel>
            <DropdownMenuGroup>
              {accounts.map((account) => {
                const isActive = account.id === currentUser.id
                return (
                  <DropdownMenuItem
                    key={account.id}
                    onSelect={() => onSwitch(account.id)}
                    aria-current={isActive ? 'true' : undefined}
                  >
                    <UserAvatar user={account} />
                    <ProfileInfo user={account} requests={requestCounts[account.id] ?? 0} />
                    <CountBadge count={requestCounts[account.id] ?? 0} />
                    {isActive && <Check aria-label="Активний профіль" />}
                  </DropdownMenuItem>
                )
              })}
            </DropdownMenuGroup>

            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={onAddProfile}>
              <UserPlus aria-hidden="true" />
              Додати профіль
            </DropdownMenuItem>

            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onSelect={onLogout}>
              <LogOut aria-hidden="true" />
              Вийти з профілю
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <PinSwitchDialog
          open={Boolean(pinFor)}
          onOpenChange={(open) => !open && setPinFor(null)}
          title="Перемкнути профіль"
          preselect={pinFor}
          onSwitched={closeMobilePanel}
        />
      </>
  )
}
