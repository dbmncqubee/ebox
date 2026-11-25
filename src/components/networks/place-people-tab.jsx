import { useMemo } from 'react'
import { Contact } from 'lucide-react'
import { useNavigate } from 'react-router-dom'

import { ListBox } from '@/components/list-box'
import { Button } from '@/components/ui/button'
import { UserAvatar } from '@/components/user-avatar'
import { canNetwork, getNetworkPeople, normalizePermissions } from '@/lib/networks'
import { plural } from '@/lib/plural'
import { peoplePath } from '@/lib/routes'
import { formatShortName } from '@/lib/user-name'

const RULE_FORMS = ['правило', 'правила', 'правил']

/**
 * Вкладка «Працівники» у вікні магазину / складу мережі: власник і учасники, що мають хоч одне правило в ЦІЙ
 * точці (скільки правил — сірим праворуч). Лише перегляд: права змінюються на сторінці «Працівники» — кнопка
 * відкриває її (з правилом «Працівники»).
 */
export function PlacePeopleTab({ network, item, onClose }) {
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
    <div className="flex flex-col gap-2">
      <ListBox as="ul" aria-label="Хто працює в цій точці">
        {people.map(({ person, owner, count }) => (
          <li key={person.id} className="flex min-h-14 items-center gap-2 px-5 py-3">
            <UserAvatar user={person} />
            <span className="flex min-w-0 flex-1 flex-col gap-1">
              <span className="truncate text-sm font-medium">{formatShortName(person)}</span>
              <span className="truncate text-xs text-muted-foreground">{person.email}</span>
            </span>
            <span className="shrink-0 text-xs text-muted-foreground">{owner ? 'Власник' : plural(count, RULE_FORMS)}</span>
          </li>
        ))}
      </ListBox>
      {people.length <= 1 && <p className="text-sm text-muted-foreground">Крім власника, тут ще ніхто не працює</p>}
      {canChange && (
        <Button type="button" variant="secondary" className="self-start max-sm:w-full" onClick={() => (onClose?.(), navigate(peoplePath(network.id)))}>
          <Contact aria-hidden="true" />
          Змінити в «Працівниках»
        </Button>
      )}
    </div>
  )
}
