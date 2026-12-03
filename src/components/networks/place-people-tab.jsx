import { useMemo } from 'react'
import { Contact } from 'lucide-react'
import { useNavigate } from 'react-router-dom'

import { ListBox } from '@/components/list-box'
import { Button } from '@/components/ui/button'
import { UserAvatar } from '@/components/user-avatar'
import { canNetwork, getNetworkPeople, isTrusted, normalizePermissions } from '@/lib/networks'
import { peoplePath } from '@/lib/routes'
import { formatShortName } from '@/lib/user-name'
import { HeaderAction } from '@/components/networks/settings-header'

/**
 * Вкладка «Працівники» у вікні магазину / складу мережі: власник і учасники, що мають хоч одне правило в ЦІЙ
 * точці (хто він — сірим праворуч). Лише перегляд: права змінюються на сторінці «Працівники» — кнопка
 * відкриває її (з правилом «Працівники»).
 */
export function PlacePeopleTab({ network, item }) {
  const navigate = useNavigate()
  const people = useMemo(() => {
    const { owner, members } = getNetworkPeople(network)
    const here = members
      .map((member) => {
        const rules = normalizePermissions(network.memberPermissions?.[member.id], network).locations?.[item.id] ?? {}
        return { person: member, count: Object.values(rules).filter(Boolean).length }
      })
      .filter((p) => p.count > 0)
    return [owner && { person: owner, owner: true }, ...here].filter(Boolean)
  }, [network, item.id])
  const canChange = canNetwork(network, 'members')

  return (
    <div className="flex flex-col gap-3">
      <ListBox as="ul" aria-label="Хто працює в цій точці">
        {people.map(({ person, owner }) => (
          <li key={person.id} className="flex min-h-14 items-center gap-3 px-4 py-2.5">
            <UserAvatar user={person} />
            <span className="flex min-w-0 flex-1 flex-col gap-1">
              <span className="truncate text-sm font-medium">{formatShortName(person)}</span>
              <span className="truncate text-xs text-muted-foreground">{person.email}</span>
            </span>
            <span className="shrink-0 text-xs text-muted-foreground">{owner ? 'Власник' : isTrusted(network, person.id) ? 'Довірений' : 'Працівник'}</span>
          </li>
        ))}
      </ListBox>
      {people.length <= 1 && <p className="text-sm text-muted-foreground">Крім власника, тут ще ніхто не працює</p>}
      {/* кнопка розділу — праворуч від його назви (рішення власника 2026-12-01) */}
      {canChange && (
        <HeaderAction>
          <Button type="button" variant="secondary" onClick={() => navigate(peoplePath(network.id))}>
            <Contact aria-hidden="true" />
            Змінити в «Працівниках»
          </Button>
        </HeaderAction>
      )}
    </div>
  )
}
