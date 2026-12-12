import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Check, ChevronsUpDown, LogOut, Sparkles, UserPlus } from 'lucide-react'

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
import { NewTag } from '@/components/new-tag'
import { useAccessRequestCounts } from '@/lib/members'
import { useSidebar } from '@/components/ui/sidebar'
import { useWhatsNewUnseen, WHATS_NEW_PATH } from '@/lib/whats-new'

/** Підпис профілю — лише ім’я «Шевченко Т. Г.» (рядок 36px, як усі пункти — рішення власника 2026-11-21: без пошти й «працює на…»). */
function ProfileInfo({ user }) {
  return <span className="min-w-0 flex-1 truncate text-left font-medium">{formatShortName(user)}</span>
}

/**
 * Кнопка профиля внизу боковой панели и меню:
 *  1) все добавленные профили (нажатие — переключиться); у каждого — число его
 *     ожидающих запрошень, даже если сейчас активен другой профиль;
 *  2) «Що нового» (ПК; на телефоні — окремим рядком у «Ще»): поки на цьому пристрої не відкривали — мітка «Нове»,
 *     а на аватарі — синя крапка;
 *  3) «Додати профіль»;
 *  4) «Вийти з профілю» — выход только из активного профиля.
 * На кнопке профиля — красная точка, если хоть у одного профиля есть запрошення.
 */
export function ProfileMenu({ compact = false, onNavigate }) {
  const navigate = useNavigate()
  const { accounts, currentUser } = useAuth()
  const [pinFor, setPinFor] = useState(null)
  // запити працівників «дозвольте працювати» до кожного профілю власника (на спільному комп’ютері — і коли активний інший профіль)
  const requestCounts = useAccessRequestCounts()
  const totalRequests = accounts.reduce((sum, a) => sum + (requestCounts[a.id] ?? 0), 0)
  // «Що нового» — у цьому меню лише на ПК: на телефоні є свій рядок у шторці «Ще» (app-menu PhoneMore)
  const { isMobile } = useSidebar()
  const unseen = useWhatsNewUnseen() && !isMobile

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
    // лишився інший профіль — працюємо в ньому; ні — головна: на сайті привітання, у програмі «Вхід» (RequireAuth)
    navigate('/', { replace: true })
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
                compact ? 'size-10 shrink-0 justify-center rounded-md' : 'h-10 min-h-10 flex-1 gap-2 rounded-md pr-3 pl-2.5'
              )}
              aria-label={`Профіль ${formatShortName(currentUser)} — відкрити меню профілів`}
            >
              <span className="relative shrink-0">
                <UserAvatar user={currentUser} className={compact ? 'size-7' : 'size-6'} fallbackClassName="text-2xs" />
                {/* запити працівників — у вузькій панелі червона крапка на аватарі */}
                {compact && <CountBadge count={totalRequests} dot />}
                {/* «Що нового» ще не відкривали — синя крапка (червона — лише справи: запити працівників) */}
                {unseen && !(compact && totalRequests) && (
                  <span className="absolute -top-0.5 -right-0.5 size-2 rounded-full bg-gs-accent ring-2 ring-sidebar">
                    <span className="sr-only">є нове в EBox</span>
                  </span>
                )}
              </span>
              {!compact && <ProfileInfo user={currentUser} />}
              {/* запити працівників — лічильник праворуч, як у пунктів панелі */}
              {!compact && <CountBadge count={totalRequests} />}
              {!compact && <ChevronsUpDown aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />}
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
            {!isMobile && (
              <DropdownMenuItem onSelect={() => navigate(WHATS_NEW_PATH)}>
                <Sparkles aria-hidden="true" />
                <span className="min-w-0 flex-1">Що нового</span>
                {unseen && <NewTag />}
              </DropdownMenuItem>
            )}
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
