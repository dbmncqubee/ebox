import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Apple, Cigarette, Droplet, Ellipsis, Loader2, Plus, Trash2, Wine } from 'lucide-react'

import { ConfirmDeleteButton } from '@/components/confirm-delete-button'
import { ActionRow, FieldRow, FormBox } from '@/components/list-box'
import { HeaderAction } from '@/components/networks/settings-header'
import { SummaryList, SummaryRow } from '@/components/summary'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { LICENSE_KINDS, LICENSE_ORDER, deleteLicense, licenseLine, licensesOf, saveLicense } from '@/lib/licenses'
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
 * ліцензії (змінити, видалити); «Додати ліцензію» вгорі праворуч відкриває вікно. Без ліцензії потрібного виду каса цей товар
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
                  status={licenseLine(l)}
                  to={`${listPath(network, store)}/${l.id}`}
                />
              ))}
            </SummaryList>
          ) : (
            <p className="text-sm text-muted-foreground">Ліцензій ще немає — касир не пробиває в цьому магазині алкоголь, пиво й тютюн.</p>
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
          {open && <LicenseForm network={network} store={store} onSaved={() => setOpen(false)} />}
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
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button type="button" variant="secondary" size="icon" aria-label="Ще дії">
            <Ellipsis aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent side="bottom" align="end" className="w-64">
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
 * Поля ліцензії: вид · номер (з витягу з реєстру) · діє з — одне під одним на всю ширину, кнопка під ними ліворуч
 * (components/list-box, як усі форми сайту). Без licenseId — нова, у вікні «Нова ліцензія» (onSaved — закрити вікно).
 * З licenseId — сторінка ліцензії: «Зберегти» під полями праворуч і назад до списку.
 */
export function LicenseForm({ network, store, licenseId, onSaved }) {
  const navigate = useNavigate()
  const current = licenseId ? licensesOf(store).find((l) => l.id === licenseId) : null
  const taken = new Set(licensesOf(store).filter((l) => l.id !== licenseId).map((l) => l.kind))
  const firstFree = LICENSE_ORDER.find((k) => !taken.has(k)) ?? 'alcohol'
  const [kind, setKind] = useState(current?.kind ?? firstFree)
  const [number, setNumber] = useState(current?.number ?? '')
  const [from, setFrom] = useState(current?.from ?? '')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const formId = current ? `license-${current.id}` : 'license-new'

  const save = async (event) => {
    event.preventDefault()
    if (taken.has(kind)) {
      setError(`Ліцензія «${LICENSE_KINDS[kind].label}» в цьому магазині вже є.`)
      return
    }
    setSaving(true)
    setError('')
    try {
      await saveLicense(network.id, store.id, { id: current?.id, kind, number, from })
      // нова — вікно закривається (рядок уже в списку); змінена — назад до списку
      if (current) navigate(listPath(network, store))
      else onSaved?.()
    } catch (err) {
      setError(err?.message || 'Не вдалося зберегти. Спробуйте ще раз.')
      setSaving(false)
    }
  }

  return (
    <>
      <form id={formId} noValidate onSubmit={save}>
        <FormBox>
          <FieldRow id={`${formId}-kind`} label="Вид ліцензії" hint={LICENSE_KINDS[kind].hint}>
            {(p) => (
              <Select
                value={kind}
                onValueChange={(v) => {
                  setKind(v)
                  setError('')
                }}
              >
                <SelectTrigger id={p.id} aria-describedby={p['aria-describedby']} className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent position="popper">
                  {LICENSE_ORDER.map((k) => (
                    <SelectItem key={k} value={k} disabled={taken.has(k)}>
                      {LICENSE_KINDS[k].label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </FieldRow>
          <FieldRow id={`${formId}-number`} label="Номер ліцензії" hint="Реєстраційний номер з витягу з реєстру ліцензій">
            {(p) => (
              <Input {...p} value={number} onChange={(e) => setNumber(e.target.value)} inputMode="numeric" maxLength={30} autoComplete="off" placeholder="990012345678" className="tabular-nums" />
            )}
          </FieldRow>
          <FieldRow id={`${formId}-from`} label="Діє з" hint="Ліцензія безстрокова — досить дати початку">
            {(p) => <Input {...p} type="date" value={from} onChange={(e) => setFrom(e.target.value)} />}
          </FieldRow>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          {current && (
            // сторінка ліцензії — «Зберегти» під полями праворуч (і на телефоні: тут немає нижньої панелі вікна)
            <ActionRow>
              <Button type="submit" disabled={saving}>
                {saving && <Loader2 className="animate-spin" aria-hidden="true" />}
                Зберегти
              </Button>
            </ActionRow>
          )}
        </FormBox>
      </form>
      {!current && (
        // вікно «Нова ліцензія» — кнопка в нижній панелі вікна (поза формою, через form), як в інших вікнах
        <DialogFooter>
          <Button type="submit" form={formId} disabled={saving}>
            {saving && <Loader2 className="animate-spin" aria-hidden="true" />}
            Додати
          </Button>
        </DialogFooter>
      )}
    </>
  )
}
