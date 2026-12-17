import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Apple, Check, Cigarette, Droplet, Ellipsis, Loader2, Plus, RefreshCw, Trash2, Wine } from 'lucide-react'

import { ConfirmDeleteButton } from '@/components/confirm-delete-button'
import { EmptyState } from '@/components/empty-state'
import { FieldRow, FormBox } from '@/components/list-box'
import { HeaderAction } from '@/components/networks/settings-header'
import { SummaryList, SummaryRow } from '@/components/summary'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { LICENSE_DIGITS, LICENSE_KINDS, LICENSE_NUMBER, LICENSE_ORDER, deleteLicense, licenseDate, licenseLine, kasaLabel, kasasMissing, licensesOf, lookupLicense, refreshLicense, saveLicense } from '@/lib/licenses'
import { showNotice } from '@/lib/notices'
import { unitOfStore } from '@/lib/prro'
import { pointPartPath } from '@/lib/routes'

export const LICENSE_ICONS = { alcohol: Wine, cider: Apple, tobacco: Cigarette, liquids: Droplet }

/** Стан рядка «Підакцизні товари» на сторінці магазину: «Алкоголь, тютюн» / «Ліцензій немає». */
export function licensesStatus(store) {
  const list = licensesOf(store)
  if (!list.length) return 'Ліцензій немає — алкоголь і тютюн не пробиваються'
  const kinds = LICENSE_ORDER.filter((k) => list.some((l) => l.kind === k)).map((k) => LICENSE_KINDS[k].label.toLowerCase())
  const text = kinds.join(', ')
  return text.charAt(0).toUpperCase() + text.slice(1)
}

const listPath = (network, store) => pointPartPath(network.id, 'stores', store.id, 'excise')

/**
 * Сторінка «Підакцизні товари» — одразу всі ліцензії, як «Організації» з ключами (власник 2026-12-09: «на странице сразу все
 * лицензии … для добавления сделай лучше окно при нажатии на кнопку»): рядки «вид · № · з дати», рядок веде на сторінку
 * ліцензії (переглянути, видалити); «Додати ліцензію» вгорі праворуч відкриває вікно. Без ліцензії потрібного виду каса цей товар
 * не пробиває. Додає й змінює власник; решта бачать список.
 */
export function licenseBlocks(network, store, canEdit) {
  const list = licensesOf(store)
  const free = LICENSE_ORDER.some((k) => !list.some((l) => l.kind === k))
  return [
    {
      title: 'Ліцензії',
      content: (
        <>
          {list.length ? (
            <SummaryList label="Ліцензії магазину">
              {LICENSE_ORDER.flatMap((kind) => list.filter((l) => l.kind === kind)).map((l) => (
                <SummaryRow
                  key={l.id}
                  icon={LICENSE_ICONS[l.kind]}
                  title={LICENSE_KINDS[l.kind]?.label ?? 'Ліцензія'}
                  status={licenseWarning(network, store, l) ?? licenseLine(l)}
                  tone={licenseWarning(network, store, l) ? 'warning' : undefined}
                  to={`${listPath(network, store)}/${l.id}`}
                />
              ))}
            </SummaryList>
          ) : (
            <EmptyState icon={Wine} title="Ліцензій ще немає">
              Касир не пробиває в цьому магазині алкоголь, пиво й тютюн.
            </EmptyState>
          )}
          {canEdit && free && (
            <HeaderAction>
              <AddLicenseButton network={network} store={store} />
            </HeaderAction>
          )}
        </>
      ),
    },
  ]
}

/** «Додати ліцензію» → вікно «Нова ліцензія» з полями; додали — вікно закривається, рядок з’являється в списку. */
function AddLicenseButton({ network, store }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button type="button" aria-haspopup="dialog" onClick={() => setOpen(true)}>
        <Plus aria-hidden="true" />
        Додати ліцензію
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Нова ліцензія</DialogTitle>
          </DialogHeader>
          {open && <NewLicenseForm network={network} store={store} onSaved={() => setOpen(false)} />}
        </DialogContent>
      </Dialog>
    </>
  )
}

/** Назва сторінки ліцензії (крок шляху) — її вид; немає такої — null (сторінка веде назад до списку). */
export function licenseTitle(store, licenseId) {
  const l = licensesOf(store).find((x) => x.id === licenseId)
  return l ? (LICENSE_KINDS[l.kind]?.label ?? 'Ліцензія') : null
}

/** «⋯» біля назви сторінки ліцензії: «Видалити ліцензію…» — через вікно підтвердження, як магазин. */
export function LicenseMenu({ network, store, licenseId }) {
  const navigate = useNavigate()
  const [confirm, setConfirm] = useState(false)
  const label = licenseTitle(store, licenseId) ?? 'Ліцензія'
  const license = licensesOf(store).find((l) => l.id === licenseId)
  // після змін у кабінеті ДПС (додали касу до ліцензії, ліцензію припинили) — взяти свіжі дані з витягу
  const refresh = async () => {
    try {
      const res = await lookupLicense(network.id, store.id, license?.number)
      const dps = res?.license
      if (dps && (res.found || res.reason === 'ENDED')) {
        await refreshLicense(network.id, store.id, licenseId, dps)
        showNotice({ title: 'Ліцензію оновлено з ДПС', text: res.found ? '' : res.message })
      } else showNotice({ title: 'Не вдалося оновити', text: res?.message || 'Кабінет ДПС не відповів. Спробуйте пізніше.' })
    } catch (error) {
      showNotice({ title: 'Не вдалося оновити', text: error?.message || 'Кабінет ДПС не відповів. Спробуйте пізніше.' })
    }
  }
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button type="button" variant="secondary" size="icon" aria-label="Ще дії">
            <Ellipsis aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent side="bottom" align="end" className="w-64">
          {license?.source === 'dps' && (
            <DropdownMenuItem onSelect={refresh}>
              <RefreshCw aria-hidden="true" />
              Оновити з ДПС
            </DropdownMenuItem>
          )}
          <DropdownMenuItem variant="destructive" onSelect={() => setConfirm(true)}>
            <Trash2 aria-hidden="true" />
            Видалити ліцензію…
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <ConfirmDeleteButton
        open={confirm}
        onOpenChange={setConfirm}
        label="Видалити ліцензію…"
        title={`Видалити ліцензію «${label}»?`}
        description={`Після цього касир у магазині «${store.name}» не зможе пробити товари за цією ліцензією.`}
        errorMessage="Не вдалося видалити. Спробуйте ще раз."
        onDelete={() => deleteLicense(network.id, store.id, licenseId)}
        onDeleted={() => navigate(listPath(network, store), { replace: true })}
      />
    </>
  )
}

/**
 * Сторінка ліцензії — лише перегляд (власник 2026-12-10: «лицензию редактировать нельзя, только просмотр или удалить, полей
 * быть не должно, только текст»): дані з витягу ДПС зведенням; видалити — у «⋯» біля назви (LicenseMenu). Інша ліцензія —
 * видалити цю й додати нову (вона знову пройде перевірку в ДПС).
 */
export function LicenseView({ network, store, licenseId }) {
  const license = licensesOf(store).find((l) => l.id === licenseId)
  if (!license) return null
  return <LicenseFacts network={network} store={store} license={license} />
}

/** Що не так з ліцензією за даними ДПС — для рядка списку (жовтим) або null. */
export function licenseWarning(network, store, license) {
  if (license?.source !== 'dps') return 'Не перевірена в ДПС — каса за нею не продає'
  if (license?.ended) return `Припинена${license.endedAt ? ` з ${licenseDate(license.endedAt)}` : ''} — каса не пробиває`
  const missing = kasasMissing(network, store.id, license)
  if (missing.length) return missing.length === 1 ? `Каси ${kasaLabel(missing[0].name, missing[0].fiscal)} немає в ліцензії — з неї не продати` : `${missing.length} кас магазину немає в ліцензії — з них не продати`
  return null
}

/**
 * Дані ліцензії з витягу ДПС зведенням: вид · діє з · місце торгівлі · каси в ліцензії; під ними — що не так (припинена,
 * каси магазину немає в ліцензії: податкова на перевірці звіряє ФН каси з ліцензією).
 */
export function LicenseFacts({ network, store, license }) {
  const missing = kasasMissing(network, store.id, license)
  // «продаж алкоголю / тютюну…» — родовий відмінок
  const kind = { alcohol: 'алкоголю', cider: 'сидру й перрі', tobacco: 'тютюну', liquids: 'рідин для е-сигарет' }[license.kind] ?? 'цих товарів'
  const rows = [
    ['Номер', license.number || '—'],
    ['Вид', LICENSE_KINDS[license.kind]?.label ?? '—'],
    ['Діє з', license.from ? `${licenseDate(license.from)}${license.ended ? (license.endedAt ? ` – ${licenseDate(license.endedAt)}` : '') : ' · безстрокова'}` : '—'],
    license.address && ['Місце торгівлі', license.address],
    Array.isArray(license.prros) && ['Каси в ліцензії', license.prros.length ? license.prros.map((n) => `ФН ${n}`).join(', ') : 'Жодної'],
  ].filter(Boolean)
  return (
    <div className="flex flex-col gap-3">
      <dl className="flex flex-col gap-3 text-sm">
        {rows.map(([k, v]) => (
          <div key={k} className="flex items-baseline justify-between gap-3">
            <dt className="shrink-0 text-muted-foreground">{k}</dt>
            <dd className="min-w-0 text-right font-medium tabular-nums [overflow-wrap:anywhere]">{v}</dd>
          </div>
        ))}
      </dl>
      {license.ended && (
        <p role="alert" className="text-sm text-destructive">
          Ліцензію припинено{license.endedAt ? ` з ${licenseDate(license.endedAt)}` : ''} — касир не пробиватиме товари за нею.
        </p>
      )}
      {license.source !== 'dps' && (
        <p className="text-sm text-gs-amber-fg">Додана без перевірки в ДПС — каса за нею не продає. Видаліть її («⋯» › «Видалити») і додайте знову: EBox звірить її з кабінетом ДПС.</p>
      )}
      {!license.ended && license.source === 'dps' && missing.length > 0 && (
        <p className="text-sm text-gs-amber-fg">
          {missing.length === 1
            ? `Каси ${kasaLabel(missing[0].name, missing[0].fiscal)} немає в ліцензії — продаж ${kind} через неї неможливий. Щоб вона теж могла продавати, зареєструйте її в цій ліцензії в кабінеті ДПС, потім «⋯» › «Оновити з ДПС».`
            : `Кас ${missing.map((k) => kasaLabel(k.name, k.fiscal)).join(', ')} немає в ліцензії — продаж ${kind} через них неможливий. Щоб вони теж могли продавати, зареєструйте їх у цій ліцензії в кабінеті ДПС, потім «⋯» › «Оновити з ДПС».`}
        </p>
      )}
    </div>
  )
}

/**
 * Вікно «Нова ліцензія», варіант C (власник 2026-12-10): одне поле — номер. Вписали — EBox шукає витяг з реєстру
 * ліцензіатів у кабінеті ДПС ключем ФОП магазину й перевіряє (server/licenses.js): ліцензія цього ФОП, цього магазину
 * (його каса чи адреса), діє. Усе так — зведення й «Додати»; ні — чому, і додати не можна. Ручного введення немає.
 */
function NewLicenseForm({ network, store, onSaved }) {
  const taken = new Set(licensesOf(store).map((l) => l.kind))
  const [number, setNumber] = useState('')
  // idle → searching → found | refused
  const [phase, setPhase] = useState('idle')
  const [found, setFound] = useState(null)
  const [why, setWhy] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const ask = useRef(0)
  const digits = number.replace(/\s+/g, '')
  // ліцензію звіряють лише з місцем торгівлі з ДПС (власник 2026-12-10: «только официальные»): без нього — нічим
  const unit = unitOfStore(network, store.id)

  // пошук за номером: усі 17 цифр і пауза 0,6 с; відповідь на старий номер — не показуємо
  useEffect(() => {
    if (!unit || !LICENSE_NUMBER.test(digits)) return undefined
    const my = ++ask.current
    const timer = setTimeout(async () => {
      setPhase('searching')
      try {
        const r = await lookupLicense(network.id, store.id, digits)
        if (my !== ask.current) return
        if (r?.found && r.license?.kind) {
          setFound(r.license)
          setPhase('found')
        } else {
          setWhy(r?.found ? 'Не вдалося визначити вид ліцензії з витягу ДПС' : r?.message || 'Ліцензію не знайдено')
          setPhase('refused')
        }
      } catch (err) {
        if (my !== ask.current) return
        setWhy(err?.message || 'Кабінет ДПС не відповів — спробуйте пізніше')
        setPhase('refused')
      }
    }, 600)
    return () => clearTimeout(timer)
  }, [digits, network.id, store.id, unit])

  const duplicate = phase === 'found' && taken.has(found.kind) ? `Ліцензія «${LICENSE_KINDS[found.kind].label}» в цьому магазині вже є` : ''

  const save = async (event) => {
    event.preventDefault()
    if (phase !== 'found' || duplicate) return
    setSaving(true)
    setError('')
    try {
      await saveLicense(network.id, store.id, { kind: found.kind, number: digits, from: found.from, dps: found })
      onSaved?.()
    } catch (err) {
      setError(err?.message || 'Не вдалося зберегти. Спробуйте ще раз.')
      setSaving(false)
    }
  }

  const hint = !unit ? (
    <span className="text-destructive">Спершу прив’яжіть магазин до місця торгівлі з ДПС: «Каса» › «Податкова» — ліцензію звіряють з ним</span>
  ) :
    phase === 'searching' ? (
      <span className="inline-flex items-center gap-1.5">
        <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
        Перевіряю в кабінеті ДПС…
      </span>
    ) : phase === 'found' ? (
      <span className="inline-flex items-center gap-1.5 text-gs-green-fg">
        <Check className="size-3.5" aria-hidden="true" />
        Ліцензія ваша й цього магазину
      </span>
    ) : phase === 'refused' ? (
      <span className="text-destructive">{why}</span>
    ) : digits ? (
      `${digits.length} з ${LICENSE_DIGITS} цифр`
    ) : (
      `Номер — ${LICENSE_DIGITS} цифр. EBox перевірить ліцензію у вашому кабінеті ДПС`
    )

  return (
    <>
      <form id="license-new" noValidate onSubmit={save}>
        <FormBox>
          <FieldRow id="license-new-number" label="Номер ліцензії" hint={<span aria-live="polite">{hint}</span>}>
            {(p) => (
              <Input
                {...p}
                value={number}
                onChange={(e) => {
                  // лише цифри, не більше 17 (номер ліцензії в реєстрі ДПС — рівно 17)
                  setNumber(e.target.value.replace(/\D/g, '').slice(0, LICENSE_DIGITS))
                  setError('')
                  setFound(null)
                  setPhase('idle')
                }}
                inputMode="numeric"
                maxLength={LICENSE_DIGITS}
                autoComplete="off"
                placeholder="17 цифр"
                disabled={!unit}
                className="tabular-nums"
              />
            )}
          </FieldRow>
          {phase === 'found' && <LicenseFacts network={network} store={store} license={{ ...found, source: 'dps' }} />}
          {(error || duplicate) && (
            <p role="alert" className="text-sm text-destructive">
              {error || duplicate}
            </p>
          )}
        </FormBox>
      </form>
      <DialogFooter>
        <Button type="submit" form="license-new" disabled={saving || phase !== 'found' || Boolean(duplicate)}>
          {saving && <Loader2 className="animate-spin" aria-hidden="true" />}
          Додати
        </Button>
      </DialogFooter>
    </>
  )
}
