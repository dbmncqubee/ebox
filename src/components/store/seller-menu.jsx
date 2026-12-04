import { Check, ChevronDown } from 'lucide-react'

import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Button } from '@/components/ui/button'
import { UserAvatar } from '@/components/user-avatar'
import { formatShortName } from '@/lib/user-name'

/**
 * Продавець на касі (рішення власника 2026-12-01, lib/sellers): у кошику під «Кошик» сірий рядок «фото · Продає Прізвище І. ⌄» —
 * хто продає зараз (хазяїн вибраного столу); натиснули — випадний список усіх, хто може продавати в магазині. Вибрали — без
 * пароля, продавцем цього ж столу: кошик лишається (lib/carts chooseSeller, власник 2026-12-03).
 *   people — [{ id, …профіль }], current — id продавця, desks — { [id людини]: номер її першого столу }, meId — хто ввійшов.
 *   trigger — своя кнопка, що відкриває список (власник 2026-12-04: продавець — на «пігулці» вибраного столу, не в шапці кошика).
 */
export function SellerMenu({ people, current, desks = {}, meId, onChoose, compact = false, trigger = null }) {
  const seller = people.find((p) => p.id === current) ?? people[0] ?? null
  if (!seller) return null
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        {trigger ? (
          trigger
        ) : compact ? (
          // ПК (власник 2026-12-03): у шапці кошика ліворуч від ⋯, як кнопка «Повернення» — 40px, без тла у спокої, фото · Прізвище І. ⌄
          <Button type="button" size="lg" variant="secondary" className="max-w-52 min-w-0 gap-2 pl-3" aria-label={`Продає ${formatShortName(seller)} — змінити продавця`}>
            <UserAvatar user={seller} className="size-6" fallbackClassName="text-xs" />
            <span className="min-w-0 truncate">{formatShortName(seller)}</span>
            <ChevronDown className="size-4 shrink-0 opacity-60" aria-hidden="true" />
          </Button>
        ) : (
        <button
          type="button"
          aria-label={`Продає ${formatShortName(seller)} — змінити продавця`}
          className="-mx-1 flex max-w-full items-center gap-2 rounded-sm px-1 text-sm text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-gs-blue aria-expanded:text-foreground"
        >
          <UserAvatar user={seller} className="size-5" fallbackClassName="text-[0.625rem]" />
          <span className="min-w-0 truncate">Продає {formatShortName(seller)}</span>
          <ChevronDown className="size-4 shrink-0" aria-hidden="true" />
        </button>
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent side="bottom" align={compact ? 'end' : 'start'} className="w-64 rounded-md">
        <DropdownMenuLabel>Хто продає на цій касі</DropdownMenuLabel>
        <DropdownMenuGroup>
          {people.map((p) => {
            const on = p.id === seller.id
            return (
              <DropdownMenuItem key={p.id} aria-current={on ? 'true' : undefined} className={on ? 'bg-gs-a100' : undefined} onSelect={() => onChoose(p.id)}>
                <UserAvatar user={p} className="size-6" fallbackClassName="text-xs" />
                <span className="min-w-0 flex-1 truncate">{formatShortName(p)}</span>
                {on ? (
                  <Check aria-hidden="true" />
                ) : desks[p.id] ? (
                  <span className="shrink-0 text-xs text-muted-foreground">стіл {desks[p.id]}</span>
                ) : p.id === meId ? (
                  <span className="shrink-0 text-xs text-muted-foreground">ви</span>
                ) : null}
              </DropdownMenuItem>
            )
          })}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
