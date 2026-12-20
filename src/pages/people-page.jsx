import { useEffect, useMemo, useRef, useState } from 'react'
import { Navigate, useParams, useSearchParams } from 'react-router-dom'
import { Contact } from 'lucide-react'

import { EmptyState, EmptyTableRow } from '@/components/empty-state'
import { PhoneRows } from '@/components/phone-rows'
import { useSidebar } from '@/components/ui/sidebar'
import { ListBox } from '@/components/list-box'
import { AccessPage, AccessRows, AccessTitle, subHasForm, subLabel } from '@/components/networks/member-access'
import { menuLabels } from '@/components/networks/menu-preview'
import { RolesButton } from '@/components/networks/roles-dialog'
import { InviteActions, InviteButton, StaffActions } from '@/components/networks/staff-controls'
import { PageHeader, TOOLBAR, TOOLBAR_ACTIONS, TOOLBAR_SEARCH } from '@/components/page'
import { NotFound } from '@/components/not-found'
import { PANEL_ACTIONS } from '@/components/panel-styles'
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
import { canNetwork, getNetworkPeople, isTrusted, normalizePermissions, placeName, soloOf, workPlacesOf } from '@/lib/networks'
import { networkPath } from '@/lib/routes'
import { smartMatch } from '@/lib/smart-search'
import { listInvites, useAccessRequests } from '@/lib/members'
import { rolesOf, workplaceOf, workplaceRules } from '@/lib/rules'
import { formatShortName } from '@/lib/user-name'
import { clockIn, hasOwnSchedule, staffDayOf } from '@/lib/work-hours'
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
 * подробиці й доступ підсторінками панелі: точка → роль (не обов’язкова) → розділи з перемикачами (components/networks/member-access, власник 2026-12-20).
 * Бачать власник і довірені (правило мережі «Працівники»). Нових працівників реєструють посиланням (ПІБ і пошта — server/members.js), призупиняють і звільняють (акаунт працівника видаляється —
 * старий власний акаунт лише прибирається з мережі) власник і довірені; довірених і себе — лише власник; свої правила й правила
 * іншого довіреного довірений не змінює (lib/rules grantedRules).
 */
export function PeoplePage() {
  const { isMobile } = useSidebar()
  const { networkId } = useParams()
  const network = useNetwork(networkId)
  const { currentUser } = useAuth()
  const [search, setSearch] = useSearchParams()
  const [query, setQuery] = useState('')
  // підсторінка доступу в панелі (components/networks/member-access): { place } | { place, section } | { network } | { preview }
  const [sub, setSub] = useState(null)
  const [subError, setSubError] = useState('')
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
  const select = (id) => {
    setSub(null)
    setSubError('')
    setSearch(id ? { who: id } : {}, { replace: true })
  }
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
  const open = (next) => {
    setSubError('')
    setSub(next)
  }
  const access = selected && !selected.owner && !selected.invite
  const firstName = selected ? selected.person.firstName || selected.name : ''
  const mine = isOwner ? null : normalizePermissions(network.memberPermissions?.[currentUser?.id], network)
  const shownSub = access ? sub : null
  const subSteps = shownSub ? subLabel(network, shownSub, firstName) : []
  const formId = 'member-access-form'
  const hours = selected && !selected.invite && (!selected.owner || (isOwner && hasOwnSchedule(network, selected.id))) ? memberHoursText(network, selected.id) : null

  return (
    <StoreLayout
      hasPanel={Boolean(selected)}
      panel={
        <SidePanel
          open={Boolean(selected)}
          onOpenChange={(open) => !open && select(null)}
          title={
            subSteps.length ? (
              <AccessTitle
                steps={[
                  { label: selected.name, onClick: () => open(null) },
                  ...subSteps.map((label, i) => ({ label, onClick: i === 0 && shownSub.section ? () => open({ place: shownSub.place }) : undefined })),
                ]}
              />
            ) : (
              (selected?.name ?? '')
            )
          }
          label={subSteps.length ? [selected.name, ...subSteps].join(' › ') : (selected?.name ?? '')}
          onBack={shownSub ? () => open(shownSub.section ? { place: shownSub.place } : null) : undefined}
          actions={!shownSub && canManage(selected) ? <StaffActions network={network} person={selected.person} request={requestBy.get(selected.id)} /> : null}
          footer={
            shownSub ? (
              subHasForm(shownSub) && !fixed ? (
                <div className={PANEL_ACTIONS}>
                  {subError && (
                    <p role="alert" className="me-auto text-sm text-destructive">
                      {subError}
                    </p>
                  )}
                  <Button type="submit" form={formId}>
                    Зберегти
                  </Button>
                </div>
              ) : subError ? (
                <p role="alert" className="text-sm text-destructive">
                  {subError}
                </p>
              ) : null
            ) : selected?.invite ? (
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
            ) : null
          }
        >
          {shownSub ? (
            <AccessPage network={network} member={selected.person} mine={mine} sub={shownSub} editable={!fixed} formId={formId} onOpen={open} onError={setSubError} />
          ) : selected && (
            <>
              <ListBox as="dl">
                <Info label="Хто" value={roleOf(selected)} />
                {state && <Info label="Стан" value={selected.invite ? `${state.label} · ${inviteMailText(selected.invite)}` : state.label} />}
                {selected.person.email && <Info label="Пошта" value={selected.person.email} />}
                {selected.invite && !solo && <Info label="Де працюватиме" value={selected.places.join(', ') || 'Ніде'} />}
                {!selected.owner && selected.seen.length > 0 && <Info label={selected.invite ? 'Бачитиме залишки' : 'Бачить залишки'} value={selected.seen.join(', ')} />}
                {selected.invite && <Info label="Роль" value={selected.sections[0]} />}
                {selected.invite && <Info label="Посилання діє до" value={dayFormat.format(new Date(selected.invite.expiresAt))} />}
                {hours && <Info label="Графік" value={hours} />}
              </ListBox>
              {fixed && <p className="text-sm text-muted-foreground">{fixed}</p>}
              {selected.invite && (
                <p className="text-sm text-muted-foreground">
                  Людина ще не відкрила лист і не створила пароль. Не знайшла лист — нехай перевірить «Спам», або надішліть ще раз: прийде нове
                  посилання на 7 днів, старе перестане діяти.
                </p>
              )}
              {access && <AccessRows network={network} rules={selected.rules} firstName={firstName} onOpen={open} />}
            </>
          )}
        </SidePanel>
      }
    >
      {/* верх — як на всіх сторінках-списках (власник 2026-12-18, варіант Б): назви немає; пошук → «Ролі» → «Новий працівник» праворуч */}
      <PageHeader title="Працівники" />
      <div className={TOOLBAR}>
        <SearchField value={query} onChange={setQuery} placeholder="Ім’я, пошта, магазин або розділ" label="Пошук працівників" className={TOOLBAR_SEARCH} />
        <div className={TOOLBAR_ACTIONS}>
          {isOwner && <RolesButton network={network} />}
          <InviteButton network={network} onChanged={reloadInvites} />
        </div>
      </div>

      {/* телефон — рядками-картками, як усі списки (власник 2026-12-18, варіант А) */}
      {isMobile ? (
        shown.length === 0 ? (
          <EmptyState icon={Contact} title="Нічого не знайдено" />
        ) : (
          <PhoneRows
            items={shown}
            label="Працівники"
            keyOf={(p) => p.id}
            row={(p) => {
              const badge = stateOf(p)
              const places = p.owner ? 'Уся мережа' : p.places.join(', ')
              return {
                lead: <UserAvatar user={p.person} className="size-10" fallbackClassName="text-sm" />,
                title: p.name,
                sub: [roleOf(p), !solo && places].filter(Boolean).join(' · '),
                value: badge ? <Badge variant={badge.variant}>{badge.label}</Badge> : null,
                label: `${p.name} — показати`,
                selected: p.id === selected?.id,
                onClick: () => select(p.id),
              }
            }}
          />
        )
      ) : (
      <div ref={frameRef} className={`${TABLE_FRAME} rows-clip`}>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead data-align="start">Працівник</TableHead>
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
                    {/* люди — від лівого краю: по центру фото стояли «драбинкою» (власник 2026-12-17) */}
                    <TableCell data-align="start">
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
      )}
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
 * Графік людини на сьогодні коротко (власник 2026-12-13, «Графік»): «Сьогодні 08:00–12:00 Магазин на Соборній, 12:30–20:00 …» /
 * «Сьогодні вихідний» / «Сьогодні відпустка». Змінює власник у «Графік».
 */
function memberHoursText(network, userId) {
  const day = staffDayOf(network, userId, workPlacesOf(network, userId), clockIn('Europe/Kyiv').date)
  const all = [...(network.stores ?? []), ...(network.warehouses ?? [])]
  if (day.kind === 'away') return 'Тимчасово не працює'
  if (day.kind !== 'work') return `Сьогодні ${{ off: 'вихідний', vacation: 'відпустка', sick: 'лікарняний' }[day.kind]}`
  return `Сьогодні ${day.shifts.map((x) => `${x.allDay ? 'цілодобово' : `${x.from}–${x.to}`} ${all.find((p) => p.id === x.at)?.name ?? ''}`.trim()).join(', ')}`
}
