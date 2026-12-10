import { useEffect, useMemo, useRef, useState } from 'react'
import { Navigate, useParams, useSearchParams } from 'react-router-dom'
import { Contact, MapPin, SlidersHorizontal } from 'lucide-react'

import { EmptyTableRow } from '@/components/empty-state'
import { ListBox } from '@/components/list-box'
import { MemberPermissionsDialog } from '@/components/networks/member-permissions-dialog'
import { CashierKeyRow, cashierKeyState, useCashierKeyPage, useCashierKeys } from '@/components/networks/cashier-key-panel'
import { menuLabels, MenuPreview } from '@/components/networks/menu-preview'
import { RolesButton } from '@/components/networks/roles-dialog'
import { InviteActions, InviteButton, StaffActions } from '@/components/networks/staff-controls'
import { WorkplaceDialog } from '@/components/networks/workplace-dialog'
import { SettingsHeader } from '@/components/networks/settings-header'
import { NotFound } from '@/components/not-found'
import { PANEL_HEADING } from '@/components/panel-styles'
import { SidePanel, StoreLayout } from '@/components/store/side-panel'
import { SearchField } from '@/components/store/store-header'
import { TABLE_FRAME } from '@/components/table-frame'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { UserAvatar } from '@/components/user-avatar'
import { useArrowSelect } from '@/hooks/use-arrow-select'
import { useAuth } from '@/hooks/use-auth'
import { useNetwork } from '@/hooks/use-networks'
import { canSeePeople } from '@/lib/menu'
import { canNetwork, getNetworkPeople, isTrusted, memberHoursAt, normalizePermissions, placeName, soloOf, workPlacesOf } from '@/lib/networks'
import { networkPath } from '@/lib/routes'
import { smartMatch } from '@/lib/smart-search'
import { listInvites, useAccessRequests } from '@/lib/members'
import { rolesOf, workplaceOf, workplaceRules } from '@/lib/rules'
import { formatShortName } from '@/lib/user-name'
import { hoursSummary, pointHoursOf } from '@/lib/work-hours'
import { cn } from '@/lib/utils'

const untilFormat = new Intl.DateTimeFormat('uk', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })
const dayFormat = new Intl.DateTimeFormat('uk', { day: 'numeric', month: 'long' })
/** Стан листа запрошення (server/members.js mailStateOf) — для рядка «Стан». */
const inviteMailText = (invite) =>
  ({
    sent: invite.mailAt ? `лист надіслано ${untilFormat.format(new Date(invite.mailAt))}` : 'лист надіслано',
    queued: 'лист надсилається',
    failed: 'лист не вдалося надіслати',
    off: 'лист не надіслано — передайте посилання самі',
  })[invite.mail] ?? 'лист надіслано'

/**
 * «Працівники» мережі чи окремої точки (рішення власника 2026-11-25): хто, де працює, які розділи бачить і стан. Натиснули — праворуч
 * подробиці, «Так бачить …» (його ліва панель) і «Що бачить і може» (components/networks/member-permissions-dialog).
 * Бачать власник і довірені (правило мережі «Працівники»). Нових працівників реєструють посиланням (ПІБ і пошта — server/members.js), призупиняють і звільняють (акаунт працівника видаляється —
 * старий власний акаунт лише прибирається з мережі) власник і довірені; довірених і себе — лише власник; свої правила й правила
 * іншого довіреного довірений не змінює (lib/rules grantedRules).
 */
export function PeoplePage() {
  const { networkId } = useParams()
  const network = useNetwork(networkId)
  const { currentUser } = useAuth()
  const [search, setSearch] = useSearchParams()
  const [query, setQuery] = useState('')
  const [editing, setEditing] = useState(null) // людина, чиє вікно «Що бачить і може» відкрито
  const [placing, setPlacing] = useState(null) // людина, чиє вікно «Місце роботи й роль» відкрито
  const isOwner = Boolean(network?.access?.isOwner)
  const requests = useAccessRequests()
  // посилання для нових працівників, які ще не створили пароль (server/members.js listInvites)
  const managesPeople = Boolean(network && canNetwork(network, 'members'))
  const [invites, setInvites] = useState([])
  const [invitesVersion, setInvitesVersion] = useState(0)
  const reloadInvites = () => setInvitesVersion((v) => v + 1)
  const memberKey = (network?.memberIds ?? []).join(',')

  useEffect(() => {
    if (network) document.title = `Працівники · ${placeName(network)} — EBox`
  }, [network])

  useEffect(() => {
    if (!managesPeople) return undefined
    let alive = true
    listInvites(networkId)
      .then((list) => alive && setInvites(list))
      .catch(() => {})
    return () => {
      alive = false
    }
    // людей у мережі стало більше (хтось створив пароль) чи менше — список «Чекає пароля» перечитуємо
  }, [managesPeople, networkId, invitesVersion, memberKey])

  const people = useMemo(() => {
    if (!network) return []
    const { owner, members } = getNetworkPeople(network)
    const places = [...network.stores, ...network.warehouses]
    const rows = members.map((person) => {
      const rules = normalizePermissions(network.memberPermissions?.[person.id], network)
      // склади свого магазину, де людина лише бачить залишки (lib/rules workplaceOf)
      const seen = new Set(workplaceOf(network, rules).sees)
      return {
        id: person.id,
        person,
        name: formatShortName(person),
        owner: false,
        trusted: isTrusted(network, person.id),
        rules,
        places: places.filter((x) => rules.locations[x.id]).map((x) => x.name),
        seen: places.filter((x) => seen.has(x.id)).map((x) => x.name),
        sections: menuLabels(network, rules),
      }
    })
    const roleList = rolesOf(network)
    const roles = new Map(roleList.map((r) => [r.key, r.label]))
    // людина вже створила пароль і є в мережі — її посилання більше не «чекає» (власник 2026-12-03: зареєстрований працівник
    // світився двічі, другим рядком «Чекає пароля», доки сторінку не відкрити наново)
    const joined = new Set(members.map((person) => (person.email ?? '').trim().toLowerCase()).filter(Boolean))
    const invited = invites.filter((invite) => !joined.has((invite.email ?? '').trim().toLowerCase())).map((invite) => {
      const person = { id: `invite:${invite.id}`, lastName: invite.lastName, firstName: invite.firstName, middleName: invite.middleName, email: invite.email }
      // де працюватиме й де лише бачитиме залишки — так само, як порахує сервер, коли людина створить пароль
      const future = workplaceOf(network, { locations: workplaceRules(network, invite.storeIds, roleList.find((r) => r.key === invite.preset) ?? null) })
      return {
        id: person.id,
        person,
        invite,
        name: formatShortName(person),
        owner: false,
        trusted: false,
        rules: null,
        places: places.filter((x) => future.works.includes(x.id)).map((x) => x.name),
        seen: places.filter((x) => future.sees.includes(x.id)).map((x) => x.name),
        sections: [roles.get(invite.preset) ?? 'Без доступу'],
      }
    })
    return [...(owner ? [{ id: owner.id, person: owner, name: formatShortName(owner), owner: true, trusted: false, rules: null, places: [], seen: [], sections: [] }] : []), ...rows, ...invited]
  }, [network, invites])

  const requestBy = new Map(requests.filter((r) => r.networkId === network?.id).map((r) => [r.userId, r]))
  /** Стан людини — лише коли є що сказати: { label, variant } або null. */
  const stateOf = (p) => {
    if (p.owner) return null
    if (p.invite) return { label: 'Запрошено', variant: 'outline' }
    if (requestBy.get(p.id)) return { label: 'Просить дозволу', variant: 'default' }
    if (network.staffAccess?.[p.id]?.paused) return { label: 'Призупинено', variant: 'outline' }
    return null
  }
  /** Чи може поточна людина призупинити / звільнити цю: власник — будь-кого, довірений — не себе й не іншого довіреного. */
  const canManage = (p) => Boolean(p && !p.owner && !p.invite && (isOwner || (p.id !== currentUser?.id && !p.trusted)))
  const roleOf = (p) => (p.owner ? 'Власник' : p.trusted ? 'Довірений' : 'Працівник')

  const selectedId = search.get('who') ?? ''
  const selected = people.find((p) => p.id === selectedId) ?? null
  const select = (id) => setSearch(id ? { who: id } : {}, { replace: true })
  // «Ключ касира» — друга сторінка панелі зі своєю адресою (?who=…&page=key); лише власник, лише працівник (не запрошення)
  const keyFor = isOwner && selected && !selected.owner && !selected.invite ? selected : null
  const keyPage = Boolean(keyFor) && search.get('page') === 'key'
  const [cashierKeys, reloadKeys] = useCashierKeys(network?.id, isOwner)
  const keyView = useCashierKeyPage({ network, person: keyPage ? keyFor.person : null, data: cashierKeys, onChanged: reloadKeys })
  const trimmed = query.trim()
  const shown = trimmed ? people.filter((p) => smartMatch(trimmed, [p.name, p.person.email, roleOf(p), p.places, p.seen, p.sections])) : people
  const frameRef = useRef(null)
  useArrowSelect({ ids: shown.map((p) => p.id), selectedId, onSelect: select, frameRef })

  if (!network) return <NotFound title="Мережу не знайдено" />
  if (!canSeePeople(network)) return <Navigate to={networkPath(network.id)} replace />

  const solo = soloOf(network)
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
  const hours = selected && !selected.owner && !selected.invite ? memberHoursText(network, selected.id) : null

  return (
    <StoreLayout
      overlay
      hasPanel={Boolean(selected)}
      panel={
        <SidePanel
          open={Boolean(selected)}
          onOpenChange={(open) => !open && select(null)}
          title={keyPage ? 'Ключ касира' : (selected?.name ?? '')}
          onBack={keyPage ? () => select(selected.id) : undefined}
          backLabel={selected?.name ?? 'Назад'}
          actions={!keyPage && canManage(selected) ? <StaffActions network={network} person={selected.person} request={requestBy.get(selected.id)} /> : null}
          footer={
            keyPage ? keyView.footer : selected?.invite ? (
              // запрошення листом (власник 2026-12-08): «Надіслати лист ще раз» → «Скасувати запрошення»
              <InviteActions
                key={selected.invite.id}
                network={network}
                invite={selected.invite}
                onChanged={reloadInvites}
                onCancelled={() => {
                  select(null)
                  reloadInvites()
                }}
              />
            ) : selected && !fixed ? (
              // спершу просте — де працює і ким (те саме, що у вікні «Новий працівник»), далі тонке — окремі дозволи
              <div className="flex w-full flex-col gap-3">
                <Button type="button" variant="secondary" className="w-full" aria-haspopup="dialog" onClick={() => setPlacing(selected)}>
                  <MapPin aria-hidden="true" />
                  Місце роботи й роль
                </Button>
                <Button type="button" className="w-full" aria-haspopup="dialog" onClick={() => setEditing(selected)}>
                  <SlidersHorizontal aria-hidden="true" />
                  Що бачить і може
                </Button>
              </div>
            ) : null
          }
        >
          {keyPage && keyView.content}
          {selected && !keyPage && (
            <>
              <ListBox as="dl">
                <Info label="Хто" value={roleOf(selected)} />
                {state && <Info label="Стан" value={selected.invite ? `${state.label} · ${inviteMailText(selected.invite)}` : state.label} />}
                {selected.person.email && <Info label="Пошта" value={selected.person.email} />}
                {!selected.owner && !solo && <Info label={selected.invite ? 'Де працюватиме' : 'Де працює'} value={selected.places.join(', ') || 'Ніде'} />}
                {!selected.owner && selected.seen.length > 0 && <Info label={selected.invite ? 'Бачитиме залишки' : 'Бачить залишки'} value={selected.seen.join(', ')} />}
                {selected.invite && <Info label="Роль" value={selected.sections[0]} />}
                {selected.invite && <Info label="Посилання діє до" value={dayFormat.format(new Date(selected.invite.expiresAt))} />}
                {hours && <Info label="Робочий час" value={hours} />}
              </ListBox>
              {keyFor && <CashierKeyRow state={cashierKeyState(cashierKeys, keyFor.id)} onOpen={() => setSearch({ who: keyFor.id, page: 'key' }, { replace: true })} />}
              {fixed && <p className="text-sm text-muted-foreground">{fixed}</p>}
              {selected.invite && (
                <p className="text-sm text-muted-foreground">
                  Людина ще не відкрила лист і не створила пароль. Не знайшла лист — нехай перевірить «Спам», або надішліть ще раз: прийде нове
                  посилання на 7 днів, старе перестане діяти.
                </p>
              )}
              {!selected.owner && !selected.invite && (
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
      {/* у самому верху праворуч від назви (рішення власника 2026-11-29, як «Додати товар»): «Керувати ролями» → «Запросити»; пошук — серед уже доданих */}
      <SettingsHeader network={network} title="Працівники" text="Натисніть людину, щоб побачити її меню й змінити, що їй можна." actions={
          <>
            {isOwner && <RolesButton network={network} />}
            <InviteButton network={network} onChanged={reloadInvites} />
          </>
        }
      />
      <SearchField value={query} onChange={setQuery} placeholder="Ім’я, пошта, магазин або розділ" label="Пошук працівників" className="flex items-center gap-2" />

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
                const places = p.owner ? 'Уся мережа' : [p.places.join(', '), p.seen.length ? `залишки: ${p.seen.join(', ')}` : ''].filter(Boolean).join(' · ')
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
                      <span className="flex items-center gap-3 font-medium">
                        <UserAvatar user={p.person} className="size-8" fallbackClassName="text-xs" />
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

      <WorkplaceDialog network={network} member={placing?.person ?? null} open={Boolean(placing)} onOpenChange={(open) => !open && setPlacing(null)} />
      <MemberPermissionsDialog
        network={network}
        member={editing?.person ?? null}
        open={Boolean(editing)}
        staffMember={Boolean(editing && editing.id !== network.ownerId)}
        onOpenChange={(open) => !open && setEditing(null)}
      />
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

/**
 * Робочий час людини коротко (рішення власника 2026-12-04): за графіком свого магазину, а де задано свій — «Назва: дні й час».
 * Одна точка без свого — графік цієї точки.
 */
function memberHoursText(network, userId) {
  if (network.staffAccess?.[userId]?.hours === 'any') return 'Будь-коли'
  const all = [...(network.stores ?? []), ...(network.warehouses ?? [])]
  const ids = workPlacesOf(network, userId)
  const places = ids.length ? all.filter((p) => ids.includes(p.id)) : all
  const own = memberHoursAt(network, userId)
  const mine = places.filter((p) => own[p.id])
  if (mine.length) return mine.map((p) => `${p.name}: ${hoursSummary(own[p.id])}`).join('; ')
  if (places.length === 1) {
    const { days } = pointHoursOf(network, places[0])
    const at = (network.stores ?? []).includes(places[0]) ? 'Як у магазину' : 'Як у складу'
    return `${at}: ${days ? hoursSummary(days) : 'цілодобово'}`
  }
  return 'Як у своїх магазинів і складів'
}
