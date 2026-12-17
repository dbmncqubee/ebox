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
import { switchAccount } from '@/lib/auth'
import { useSafeLogout } from '@/components/app/safe-logout'
import { formatShortName } from '@/lib/user-name'
import { PinSwitchDialog } from '@/components/pin-switch-dialog'
import { hasPin } from '@/lib/pin'
import { lockEnabled } from '@/lib/lock'
import { CountBadge } from '@/components/count-badge'
import { useAccessRequestCounts } from '@/lib/members'

/** Підпис профілю — лише ім’я «Шевченко Т. Г.» (рядок 36px, як усі пункти — рішення власника 2026-11-21: без пошти й «працює на…»). */
function ProfileInfo({ user }) {
  return <span className="min-w-0 flex-1 truncate text-left font-medium group-data-[thin]/menu:sr-only">{formatShortName(user)}</span>
}

/**
 * Кнопка профиля внизу боковой панели и меню:
 *  1) все добавленные профили (нажатие — переключиться); у каждого — число его
 *     ожидающих запрошень, даже если сейчас активен другой профиль;
 *  2) «Додати профіль»;
 *  3) «Вийти з профілю» — выход только из активного профиля.
 * На кнопке профиля — красная точка, если хоть у одного профиля есть запрошення.
 */
// pill — телефон, меню «Ще»: «пігулка» з тлом, як кнопки над нею, аватар 32px з відступом 4px (власник 2026-12-17)
export function ProfileMenu({ compact = false, pill = false, onNavigate }) {
  const navigate = useNavigate()
  const { accounts, currentUser } = useAuth()
  const [pinFor, setPinFor] = useState(null)
  // запити працівників «дозвольте працювати» до кожного профілю власника (на спільному комп’ютері — і коли активний інший профіль)
  const requestCounts = useAccessRequestCounts()
  const totalRequests = accounts.reduce((sum, a) => sum + (requestCounts[a.id] ?? 0), 0)
  // лишився інший профіль — працюємо в ньому; ні — головна: на сайті привітання, у програмі «Вхід» (RequireAuth)
  const { requestLogout, dialog: logoutDialog } = useSafeLogout(() => {
    onNavigate?.()
    navigate('/', { replace: true })
  })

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

  // спершу пробуємо надіслати незбережене; не вийшло — питаємо (components/app/safe-logout.jsx). Панель на телефоні закриваємо
  // вже після виходу: вікно питання живе в цьому меню й зникло б разом із панеллю
  const onLogout = () => {
    requestLogout(currentUser.id)
  }

  return (
      <>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              className={cn(
                'flex min-w-0 items-center text-left text-sm outline-none transition-colors hover:bg-gs-a200 focus-visible:bg-gs-a200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gs-blue data-[state=open]:bg-gs-a200',
                // як усі кнопки панелі (рішення власника 2026-11-26): рядок 36px, аватар 24px усередині (центр — там, де значки
                // пунктів), лише ім’я — без «Власник»; праворуч ⇅, як у кнопки мережі (кнопка зі списком — завжди зі стрілкою, рішення
                // власника 2026-12-01); вузька панель — кнопка 36px з аватаром 28px
                // min-h-10: у меню «Ще» на телефоні кнопка стоїть у стовпчику, і flex-1 стискав її по висоті нижче 40px (власник 2026-12-04)
                compact ? 'size-10 shrink-0 justify-center rounded-ctl' : pill ? 'h-10 min-h-10 flex-1 gap-2 rounded-full pr-3.5 pl-1 active:bg-gs-a200' : 'h-10 min-h-10 flex-1 gap-2 rounded-ctl pr-3 pl-2.5 group-data-[compact]/menu:pl-2 group-data-[thin]/menu:w-10 group-data-[thin]/menu:flex-none group-data-[thin]/menu:pr-0'
              )}
              aria-label={`Профіль ${formatShortName(currentUser)} — відкрити меню профілів`}
            >
              <span className="relative shrink-0">
                <UserAvatar user={currentUser} className={pill ? 'size-8' : compact ? 'size-7' : 'size-6'} fallbackClassName="text-2xs" />
                {/* запити працівників — у вузькій панелі червона крапка на аватарі */}
                {compact && <CountBadge count={totalRequests} dot />}
                {/* ліва панель, згорнута до значків (components/app/app-menu.jsx): ім’я сховане — запити крапкою на аватарі */}
                {!compact && !pill && <CountBadge count={totalRequests} dot className="hidden group-data-[thin]/menu:block" />}
              </span>
              {!compact && <ProfileInfo user={currentUser} />}
              {/* запити працівників — лічильник праворуч, як у пунктів панелі */}
              {!compact && <CountBadge count={totalRequests} className="group-data-[thin]/menu:hidden" />}
              {!compact && <ChevronsUpDown aria-hidden="true" className="size-4 shrink-0 text-muted-foreground group-data-[thin]/menu:hidden" />}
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
                    <UserAvatar user={account} className="size-5" fallbackClassName="text-2xs" />
                    <ProfileInfo user={account} />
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
        {logoutDialog}
      </>
  )
}
