import { useEffect, useMemo, useRef, useState } from 'react'
import { Navigate, useParams, useSearchParams } from 'react-router-dom'
import { Clock, Contact, SlidersHorizontal } from 'lucide-react'

import { EmptyTableRow } from '@/components/empty-state'
import { ListBox } from '@/components/list-box'
import { MemberPermissionsDialog } from '@/components/networks/member-permissions-dialog'
import { menuLabels, MenuPreview } from '@/components/networks/menu-preview'
import { AddStaffButton, StaffActions } from '@/components/networks/staff-controls'
import { StaffHoursSection } from '@/components/networks/work-hours-section'
import { NotFound } from '@/components/not-found'
import { PageHeader } from '@/components/page'
import { PANEL_HEADING } from '@/components/panel-styles'
import { SidePanel, StoreLayout } from '@/components/store/side-panel'
import { SearchField } from '@/components/store/store-header'
import { TABLE_FRAME } from '@/components/table-frame'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { UserAvatar } from '@/components/user-avatar'
import { useArrowSelect } from '@/hooks/use-arrow-select'
import { useAuth } from '@/hooks/use-auth'
import { useNetwork } from '@/hooks/use-networks'
import { canSeePeople } from '@/lib/menu'
import { getNetworkPeople, isTrusted, memberHoursOf, normalizePermissions, placeName, soloOf } from '@/lib/networks'
import { networkPath } from '@/lib/routes'
import { smartMatch } from '@/lib/smart-search'
import { useAccessRequests, useStaff } from '@/lib/staff'
import { formatShortName } from '@/lib/user-name'
import { daysOf, hoursSummary } from '@/lib/work-hours'
import { cn } from '@/lib/utils'

/**
 * «Працівники» мережі чи окремої точки (рішення власника 2026-11-25): хто, де працює, які розділи бачить і стан. Натиснули — праворуч
 * подробиці, «Так бачить …» (його ліва панель) і «Що бачить і може» (components/networks/member-permissions-dialog).
 * Бачать власник і довірені (правило мережі «Працівники»). Додає, призупиняє й звільняє — лише власник; свої правила й правила
 * іншого довіреного довірений не змінює (lib/rules grantedRules).
 */
export function PeoplePage() {
  const { networkId } = useParams()
  const network = useNetwork(networkId)
  const { currentUser } = useAuth()
  const [search, setSearch] = useSearchParams()
  const [query, setQuery] = useState('')
  const [editing, setEditing] = useState(null) // людина, чиє вікно «Що бачить і може» відкрито
  const [hoursOpen, setHoursOpen] = useState(false)
  const isOwner = Boolean(network?.access?.isOwner)
  const staff = useStaff(isOwner)
  const requests = useAccessRequests()

  useEffect(() => {
    if (network) document.title = `Працівники · ${placeName(network)} — EBox`
  }, [network])

  const people = useMemo(() => {
    if (!network) return []
    const { owner, members } = getNetworkPeople(network)
    const places = [...network.stores, ...network.warehouses]
    const rows = members.map((person) => {
      const rules = normalizePermissions(network.memberPermissions?.[person.id], network)
      return {
        id: person.id,
        person,
        name: formatShortName(person),
        owner: false,
        trusted: isTrusted(network, person.id),
        rules,
        places: places.filter((x) => rules.locations[x.id]).map((x) => x.name),
        sections: menuLabels(network, rules),
      }
    })
    return owner ? [{ id: owner.id, person: owner, name: formatShortName(owner), owner: true, trusted: false, rules: null, places: [], sections: [] }, ...rows] : rows
  }, [network])

  const staffById = new Map(staff.staff.map((s) => [s.id, s]))
  const requestBy = new Map(requests.map((r) => [r.staffId, r]))
  /** Стан людини — лише коли є що сказати: { label, variant } або null. Стан працівника знає лише його власник. */
  const stateOf = (p) => {
    if (p.owner || !isOwner) return null
    const info = staffById.get(p.id)
    if (requestBy.get(p.id)) return { label: 'Просить дозволу', variant: 'default' }
    if (info?.status === 'paused') return { label: 'Призупинено', variant: 'outline' }
    if (info && !info.joined) return { label: 'Чекає входу', variant: 'outline' }
    return null
  }
  const roleOf = (p) => (p.owner ? 'Власник' : p.trusted ? 'Довірений' : 'Працівник')

  const selectedId = search.get('who') ?? ''
  const selected = people.find((p) => p.id === selectedId) ?? null
  const select = (id) => setSearch(id ? { who: id } : {}, { replace: true })
  const trimmed = query.trim()
  const shown = trimmed ? people.filter((p) => smartMatch(trimmed, [p.name, p.person.email, roleOf(p), p.places, p.sections])) : people
  const frameRef = useRef(null)
  useArrowSelect({ ids: shown.map((p) => p.id), selectedId, onSelect: select, frameRef })

  if (!network) return <NotFound title="Мережу не знайдено" />
  if (!canSeePeople(network)) return <Navigate to={networkPath(network.id)} replace />

  const solo = soloOf(network)
  const common = daysOf(network.staffHours)
  const info = selected ? staffById.get(selected.id) : null
  // чому правил не змінити: власник має все; свої й іншого довіреного — лише власник
  const fixed = !selected
    ? ''
    : selected.owner
      ? 'Власник бачить і може все.'
      : isOwner
        ? ''
        : selected.id === currentUser?.id
          ? 'Свої правила змінює лише власник.'
          : selected.trusted
            ? 'Правила довіреного змінює лише власник.'
            : ''
  const state = selected ? stateOf(selected) : null
  const hours = selected && !selected.owner && info ? memberHoursOf(network, selected.id) : null

  return (
    <StoreLayout
      overlay
      hasPanel={Boolean(selected)}
      panel={
        <SidePanel
          open={Boolean(selected)}
          onOpenChange={(open) => !open && select(null)}
          title={selected?.name ?? ''}
          actions={selected && info && isOwner ? <StaffActions network={network} person={selected.person} info={info} request={requestBy.get(selected.id)} onChanged={staff.reload} /> : null}
          footer={
            selected && !fixed ? (
              <Button type="button" className="w-full" aria-haspopup="dialog" onClick={() => setEditing(selected)}>
                <SlidersHorizontal aria-hidden="true" />
                Що бачить і може
              </Button>
            ) : null
          }
        >
          {selected && (
            <>
              <ListBox as="dl">
                <Info label="Хто" value={roleOf(selected)} />
                {state && <Info label="Стан" value={state.label} />}
                {isOwner && !selected.owner && !info && !staff.loading && !staff.error && <Info label="Акаунт" value="Власний" />}
                {(info?.email || selected.person.email) && <Info label="Пошта" value={info?.email || selected.person.email} />}
                {!selected.owner && !solo && <Info label="Де працює" value={selected.places.join(', ') || 'Ніде'} />}
                {hours && <Info label="Робочий час" value={hours.kind === 'any' || (hours.kind === 'network' && !common) ? 'Без обмежень' : hoursSummary(hours.kind === 'own' ? hours.days : common)} />}
              </ListBox>
              {fixed && <p className="text-sm text-muted-foreground">{fixed}</p>}
              {!selected.owner && (
                <section className="flex flex-col gap-3">
                  <h3 className={PANEL_HEADING}>Так бачить {selected.person.firstName || selected.name}</h3>
                  <MenuPreview network={network} rules={selected.rules} />
                </section>
              )}
            </>
          )}
        </SidePanel>
      }
    >
      <PageHeader title="Працівники" />
      <div className="flex flex-wrap items-center gap-3">
        <SearchField value={query} onChange={setQuery} placeholder="Ім’я, пошта, магазин або розділ" label="Пошук працівників" className="flex min-w-64 flex-1 items-center gap-2" />
        {isOwner && (
          <>
            <Button type="button" variant="secondary" aria-haspopup="dialog" onClick={() => setHoursOpen(true)}>
              <Clock aria-hidden="true" />
              Робочий час
            </Button>
            <AddStaffButton network={network} onChanged={staff.reload} />
          </>
        )}
      </div>
      {isOwner && staff.error && (
        <p role="alert" className="text-sm text-destructive">
          {staff.error}
        </p>
      )}

      <div ref={frameRef} className={TABLE_FRAME}>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Працівник</TableHead>
              {!solo && <TableHead className="@max-[38rem]:hidden">Де працює</TableHead>}
              <TableHead className="@max-[52rem]:hidden">Що бачить</TableHead>
              <TableHead>Хто</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {shown.length === 0 ? (
              <EmptyTableRow colSpan={solo ? 3 : 4} icon={Contact} title="Нічого не знайдено" />
            ) : (
              shown.map((p) => {
                const badge = stateOf(p)
                const places = p.owner ? 'Уся мережа' : p.places.join(', ')
                const sections = p.owner ? 'Усе' : p.sections.join(', ')
                return (
                  <TableRow
                    key={p.id}
                    data-row-id={p.id}
                    tabIndex={0}
                    aria-label={`${p.name} — показати`}
                    data-state={p.id === selected?.id ? 'selected' : undefined}
                    onClick={() => select(p.id)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault()
                        select(p.id)
                      }
                    }}
                    className="cursor-pointer outline-none focus-visible:bg-gs-a100 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-gs-blue"
                  >
                    <TableCell>
                      <span className="flex items-center gap-2 font-medium">
                        <UserAvatar user={p.person} className="size-6" fallbackClassName="text-2xs" />
                        {p.name}
                      </span>
                    </TableCell>
                    {!solo && <TableCell className={cn('whitespace-normal @max-[38rem]:hidden', !places && 'text-muted-foreground')}>{places || '—'}</TableCell>}
                    <TableCell className={cn('whitespace-normal @max-[52rem]:hidden', !sections && 'text-muted-foreground')}>{sections || 'Доступу ще немає'}</TableCell>
                    <TableCell>
                      <span className="flex flex-wrap items-center justify-center gap-2">
                        {roleOf(p)}
                        {badge && <Badge variant={badge.variant}>{badge.label}</Badge>}
                      </span>
                    </TableCell>
                  </TableRow>
                )
              })
            )}
          </TableBody>
        </Table>
      </div>

      <MemberPermissionsDialog
        network={network}
        member={editing?.person ?? null}
        open={Boolean(editing)}
        staffMember={Boolean(editing && staffById.get(editing.id))}
        onOpenChange={(open) => !open && setEditing(null)}
      />
      <Dialog open={hoursOpen} onOpenChange={setHoursOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Робочий час</DialogTitle>
          </DialogHeader>
          <StaffHoursSection network={network} />
        </DialogContent>
      </Dialog>
    </StoreLayout>
  )
}

function Info({ label, value }) {
  return (
    <div className="flex items-baseline justify-between gap-3 px-3 py-3 text-sm">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-right break-words">{value}</dd>
    </div>
  )
}
