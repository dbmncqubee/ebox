import { useMemo, useState } from 'react'
import { UserCog } from '@/components/icons'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Separator } from '@/components/ui/separator'
import { MemberPermissionsDialog } from '@/components/networks/member-permissions-dialog'
import { StaffActions, StaffControls } from '@/components/networks/staff-controls'
import { useAccessRequests, useStaff } from '@/lib/staff'
import { UserAvatar } from '@/components/user-avatar'
import { getNetworkPeople } from '@/lib/networks'
import { formatShortName } from '@/lib/user-name'
import { Hint } from '@/components/ui/tooltip'

/**
 * Вкладка «Команда»: (власник) «Додати працівника» і робочий час → лінія → люди: власник, працівники (стан:
 * «чекає входу» / «призупинено»; дії «⋯»: посилання, дозвіл поза робочим часом, призупинити, звільнити) і учасники
 * з власним акаунтом (додані раніше). Права кожного — кнопка налаштування в рядку. Блоки через 16px.
 */
export function NetworkMembersTab({ network }) {
  const { owner, members } = useMemo(() => getNetworkPeople(network), [network])
  const isOwner = Boolean(network.access?.isOwner)
  const staff = useStaff(isOwner)
  const staffById = new Map(staff.staff.map((s) => [s.id, s]))
  // працівник надіслав запит «дозвольте працювати» — мітка «Просить дозволу» і «Дозволити» / «Відхилити» в «⋯»
  const requests = useAccessRequests()
  const requestBy = new Map(requests.map((r) => [r.staffId, r]))
  // Участник, чьи настройки открыты в окне «Налаштування учасника» (права + удаление)
  const [settingsForId, setSettingsForId] = useState(null)
  const settingsFor = members.find((m) => m.id === settingsForId)

  return (
    <div className="flex flex-col gap-4">
      {isOwner && <StaffControls network={network} onChanged={staff.reload} />}

      <Separator />

      <PeopleSection title="Учасники">
        {owner && <PersonRow person={owner} badge="Власник" />}
        {members.map((member) => {
          const info = staffById.get(member.id)
          const request = isOwner ? requestBy.get(member.id) : null
          const badge = request ? 'Просить дозволу' : !info ? 'Власний акаунт' : info.status === 'paused' ? 'Призупинено' : !info.joined ? 'Чекає входу' : 'Працівник'
          return (
          <PersonRow
            key={member.id}
            person={member}
            badge={badge}
            badgeVariant={request ? 'default' : info?.status === 'paused' || (info && !info.joined) ? 'outline' : 'secondary'}
            extra={info && isOwner ? <StaffActions network={network} person={member} info={info} request={request} onChanged={staff.reload} /> : null}
            action={
              <Hint label="Налаштування учасника">
              <Button
                type="button"
                variant="secondary"
                size="icon"
                className="shrink-0 text-muted-foreground hover:text-foreground"
                aria-label={`Налаштування учасника «${formatShortName(member)}»`}
                aria-haspopup="dialog"
                onClick={() => setSettingsForId(member.id)}
              >
                <UserCog aria-hidden="true" />
              </Button>
              </Hint>
            }
          />
          )
        })}
      </PeopleSection>

      <MemberPermissionsDialog
        network={network}
        member={settingsFor}
        open={Boolean(settingsFor)}
        staffMember={Boolean(settingsFor && staffById.get(settingsFor.id))}
        onOpenChange={(open) => !open && setSettingsForId(null)}
      />

    </div>
  )
}

/** Заголовок раздела → список 16px (gap-4); строки списка через линию. */
function PeopleSection({ title, children }) {
  return (
    <section className="flex flex-col gap-4">
      <h3 className="text-sm font-medium">{title}</h3>
      <ul className="flex max-h-72 flex-col divide-y overflow-y-auto">{children}</ul>
    </section>
  )
}

/** Строка человека: аватар → имя и ID → метка → действие, через 16px (gap-4), сверху/снизу 12px. */
function PersonRow({ person, badge, badgeVariant = 'secondary', action, extra = null }) {
  if (!person) return null
  return (
    <li className="flex items-center gap-4 py-3">
      <UserAvatar user={person} />
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <span className="truncate text-sm font-medium">{formatShortName(person)}</span>
        <span className="truncate text-xs text-muted-foreground">{person.email}</span>
      </div>
      <Badge variant={badgeVariant} className="shrink-0">
        {badge}
      </Badge>
      {extra}
      {action ?? <span className="size-10 shrink-0" aria-hidden="true" />}
    </li>
  )
}

