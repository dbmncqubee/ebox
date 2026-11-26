import { useCallback, useEffect, useId, useState } from 'react'
import { Link } from 'react-router-dom'
import { AlertCircle, BookOpen, Check, Copy, Eye, EyeOff, KeyRound, Loader2, Plus, Store, Warehouse } from 'lucide-react'

import { ConfirmDeleteButton } from '@/components/confirm-delete-button'
import { EmptyState } from '@/components/empty-state'
import { ListBox, ListRow, SwitchRow } from '@/components/list-box'
import { Segmented } from '@/components/segmented'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Hint } from '@/components/ui/tooltip'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { ordersPath } from '@/lib/routes'
import { apiOf, apiPlacesOf, MAX_API_KEYS, NP_PAYMENTS, STOCK_MODES } from '@/lib/api-core'
import { apiBaseUrl, createApiKey, listApiKeys, npCities, npDeleteKey, npKeyInfo, npSaveKey, npWarehouses, revokeApiKey, saveApiSettings } from '@/lib/site-api'
import { cn } from '@/lib/utils'

/*
 * Сторінка «Сайт і API» (ліва панель, «Продаж»; рішення власника 2026-11-26): інтернет-магазин бере товари мережі за ключем.
 * Ключ — лише на всю мережу (окремому магазину мережі — ні). Усе зберігається одразу. Документація — #/api (без входу).
 */

const STOCK_OPTIONS = Object.entries(STOCK_MODES).map(([value, m]) => ({ value, label: m.label }))
const PLACES_OPTIONS = [
  { value: 'all', label: 'Усі точки' },
  { value: 'chosen', label: 'Вибрані' },
]
const formatDateTime = (iso) => new Date(iso).toLocaleString('uk-UA', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })

function useSaver(network) {
  const [error, setError] = useState('')
  const save = useCallback(
    async (patch) => {
      setError('')
      try {
        await saveApiSettings(network.id, patch)
      } catch (err) {
        setError(err?.message || 'Не вдалося зберегти. Спробуйте ще раз.')
      }
    },
    [network.id]
  )
  return { save, error }
}

function SaveError({ error }) {
  if (!error) return null
  return (
    <Alert variant="destructive">
      <AlertCircle aria-hidden="true" />
      <AlertDescription>{error}</AlertDescription>
    </Alert>
  )
}

/** «API працює» — вимикач. */
export function ApiSwitch({ network }) {
  const id = useId()
  const api = apiOf(network)
  const { save, error } = useSaver(network)
  return (
    <div className="flex flex-col gap-3">
      <SaveError error={error} />
      <ListBox>
        <SwitchRow
          id={`${id}-on`}
          label="API працює"
          description={api.enabled ? 'Сайт отримує товари за ключем. Вимкнете — ключі перестануть відповідати.' : 'Поки вимкнено, сайт за ключем нічого не отримає.'}
          checked={api.enabled}
          onChange={(enabled) => save({ enabled })}
        />
      </ListBox>
    </div>
  )
}

/** Що бачить сайт про залишок: точно чи «є / закінчується / немає», поріг, з яких точок, лише наявне. */
export function ApiStock({ network }) {
  const id = useId()
  const api = apiOf(network)
  const { save, error } = useSaver(network)
  const places = apiPlacesOf(network)
  const chosen = api.places === 'all' ? null : new Set(api.places)
  const toggle = (placeId, on) => {
    const next = new Set(chosen ?? places.map((p) => p.id))
    if (on) next.add(placeId)
    else next.delete(placeId)
    // зняли останню — не даємо: хоча б одна точка
    if (!next.size) return
    save({ places: next.size === places.length ? 'all' : [...next] })
  }

  return (
    <div className="flex flex-col gap-3">
      <SaveError error={error} />
      <ListBox>
        <div className="flex flex-col gap-2 px-3 py-3">
          <Segmented label="Що бачить сайт" showLabel options={STOCK_OPTIONS} value={api.stock} onChange={(stock) => save({ stock })} />
          <p className="text-xs text-muted-foreground">{STOCK_MODES[api.stock].text}</p>
          <p className="text-xs text-muted-foreground">«Закінчується» — коли залишок менший за «Мінімальний залишок» товару в цій точці. Не задано — лише «є» чи «немає».</p>
        </div>
        {places.length > 1 && (
          <div className="flex flex-col gap-2 px-3 py-3">
            <Segmented
              label="Рахувати залишок"
              showLabel
              options={PLACES_OPTIONS}
              value={chosen ? 'chosen' : 'all'}
              onChange={(mode) => save({ places: mode === 'all' ? 'all' : places.map((p) => p.id) })}
            />
            <p className="text-xs text-muted-foreground">
              {chosen ? 'Лише з позначених точок.' : 'Сума всіх магазинів і складів; нові точки додаються самі.'} Залишок кожної точки сайт теж бачить.
            </p>
            {chosen && (
              <ul className="flex flex-col gap-1" aria-label="Точки, з яких рахувати залишок">
                {places.map((p) => {
                  const Icon = p.kind === 'store' ? Store : Warehouse
                  const boxId = `${id}-${p.id}`
                  return (
                    <li key={p.id}>
                      <label htmlFor={boxId} className="flex min-h-9 cursor-pointer items-center gap-2 rounded-md px-2 text-sm hover:bg-gs-a100">
                        <span className="relative flex size-4 shrink-0 items-center justify-center">
                          <input
                            id={boxId}
                            type="checkbox"
                            checked={chosen.has(p.id)}
                            onChange={(e) => toggle(p.id, e.target.checked)}
                            className="peer size-4 cursor-pointer appearance-none rounded-[6px] bg-input outline-none transition-shadow dark:bg-input/30 checked:bg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gs-blue"
                          />
                          <Check className="pointer-events-none absolute hidden size-3 stroke-[3] text-primary-foreground peer-checked:block" aria-hidden="true" />
                        </span>
                        <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                        <span className="min-w-0 truncate">{p.name}</span>
                      </label>
                    </li>
                  )
                })}
              </ul>
            )}
          </div>
        )}
        <SwitchRow
          id={`${id}-instock`}
          label="Лише те, що є в наявності"
          description="Товари й варіанти, яких немає, сайт не отримає; з’являться — прийдуть самі."
          checked={api.onlyInStock}
          onChange={(onlyInStock) => save({ onlyInStock })}
        />
      </ListBox>
    </div>
  )
}

/** «Замовлення з сайту»: приймати (POST /api/v1/orders) і хто виконує — магазин, де більше товару, чи вибраний. */
export function ApiOrders({ network }) {
  const id = useId()
  const api = apiOf(network)
  const { save, error } = useSaver(network)
  const stores = network.stores ?? []
  return (
    <div className="flex flex-col gap-3">
      <SaveError error={error} />
      <ListBox>
        <SwitchRow
          id={`${id}-on`}
          label="Приймати замовлення з сайту"
          description="Нові замовлення з’являються в «Замовленнях» (ліва панель). Поки замовлення відкрите, товар зарезервовано — сайт бачить залишок без нього."
          checked={api.orders}
          onChange={(orders) => save({ orders })}
        />
        {api.orders && stores.length > 1 && (
          <div className="flex flex-col gap-2 px-3 py-3">
            <Label htmlFor={`${id}-store`}>Хто виконує</Label>
            <Select value={api.orderStore} onValueChange={(orderStore) => save({ orderStore })}>
              <SelectTrigger id={`${id}-store`} className="w-full sm:w-80">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="auto">Автоматично — де більше товару</SelectItem>
                {stores.map((s) => (
                  <SelectItem key={s.id} value={s.id}>
                    {s.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground">Магазин можна змінити в самому замовленні.</p>
          </div>
        )}
      </ListBox>
      {api.orders && (
        <Button asChild variant="secondary" className="self-start">
          <Link to={ordersPath(network.id)}>Відкрити «Замовлення»</Link>
        </Button>
      )}
    </div>
  )
}

/**
 * «Нова пошта»: ключ API мережі — у EBox (сайт його не бачить). З ним сайт підказує покупцю міста й відділення (API EBox),
 * далі — накладні із «Замовлень».
 */
export function ApiNovaPoshta({ network }) {
  const id = useId()
  const [info, setInfo] = useState(null)
  const [key, setKey] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    let alive = true
    npKeyInfo(network.id).then((r) => alive && setInfo(r), (e) => alive && setError(e?.message || 'Не вдалося завантажити'))
    return () => {
      alive = false
    }
  }, [network.id])
  const connect = async (event) => {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      setInfo(await npSaveKey(network.id, key.trim()))
      setKey('')
    } catch (err) {
      setError(err?.message || 'Не вдалося підключити')
    } finally {
      setBusy(false)
    }
  }
  if (!info && !error) {
    return (
      <p className="flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="size-4 animate-spin" aria-hidden="true" /> Завантажуємо…
      </p>
    )
  }
  return (
    <div className="flex flex-col gap-3">
      <SaveError error={error} />
      {info?.connected ? (
        <ListBox>
          <ListRow
            title="Підключено"
            description={<span className="font-mono text-xs text-gs-1000">{info.hint}</span>}
            end={
              <ConfirmDeleteButton
                iconOnly
                label="Відключити Нову пошту"
                title="Відключити Нову пошту?"
                description="Ключ буде стерто з сервера EBox. Підказки міст і відділень на сайті працюватимуть і далі (довідник відкритий), накладні — ні."
                errorMessage="Не вдалося. Спробуйте ще раз."
                onDelete={async () => setInfo(await npDeleteKey(network.id))}
              />
            }
          />
        </ListBox>
      ) : null}
      {info?.connected && <NpWaybills network={network} />}
      {info?.connected ? null : (
        <form onSubmit={connect} className="flex flex-col gap-2">
          <Label htmlFor={`${id}-key`}>Ключ API Нової пошти</Label>
          <div className="flex flex-wrap gap-2">
            <Input
              id={`${id}-key`}
              value={key}
              onChange={(e) => setKey(e.target.value)}
              placeholder="32 символи"
              autoComplete="off"
              spellCheck={false}
              className="min-w-0 flex-1 font-mono sm:max-w-96"
            />
            <Button type="submit" variant="secondary" disabled={busy || !key.trim()}>
              {busy && <Loader2 className="animate-spin" aria-hidden="true" />}
              Підключити
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">Бізнес-кабінет Нової пошти → «Налаштування» → «Безпека» → «Створити ключ». Ключ перевіримо й збережемо зашифрованим.</p>
        </form>
      )}
    </div>
  )
}

const NP_PAYMENT_OPTIONS = Object.entries(NP_PAYMENTS).map(([value, p]) => ({ value, label: p.label }))

/**
 * ТТН автоматично (рішення власника 2026-11-26): вимикач, як платить покупець, звідки відправляєте (місто й відділення), посилка.
 * Оголошена вартість — сума замовлення, післяплата — до сплати, доставку платить отримувач. Створюється, коли замовлення прийняли.
 */
function NpWaybills({ network }) {
  const id = useId()
  const api = apiOf(network)
  const np = api.np
  const { save, error } = useSaver(network)
  // лише змінене — решту saveApiSettings бере з мережі, як вона є зараз
  const set = (patch) => save({ np: patch })
  const [weight, setWeight] = useState(String(np.weight).replace('.', ','))
  const [description, setDescription] = useState(np.description)
  useEffect(() => setWeight(String(np.weight).replace('.', ',')), [np.weight])
  useEffect(() => setDescription(np.description), [np.description])
  return (
    <div className="flex flex-col gap-3">
      <SaveError error={error} />
      <ListBox>
        <SwitchRow
          id={`${id}-auto`}
          label="Створювати ТТН автоматично"
          description="Замовлення з доставкою Новою поштою прийняли — EBox сам створює накладну: покупець, відділення, оголошена вартість на суму замовлення, оплата при отриманні. Вам — лише принести посилку. Скасували замовлення — ТТН видаляється."
          checked={np.autoTtn}
          onChange={(autoTtn) => set({ autoTtn })}
        />
        <div className="flex flex-col gap-2 px-3 py-3">
          <Segmented label="Гроші за товар" showLabel options={NP_PAYMENT_OPTIONS} value={np.payment} onChange={(payment) => set({ payment })} />
          <p className="text-xs text-muted-foreground">{NP_PAYMENTS[np.payment].text}</p>
        </div>
        <div className="flex flex-col gap-2 px-3 py-3">
          <span className="text-sm font-medium">Звідки відправляєте</span>
          <NpPlacePicker network={network} np={np} onPick={set} />
        </div>
        <div className="grid gap-3 px-3 py-3 sm:grid-cols-[10rem_minmax(0,1fr)]">
          <div className="flex flex-col gap-2">
            <Label htmlFor={`${id}-w`}>Вага посилки, кг</Label>
            <Input
              id={`${id}-w`}
              value={weight}
              inputMode="decimal"
              onChange={(e) => setWeight(e.target.value)}
              onBlur={() => {
                const n = Number(weight.replace(',', '.'))
                if (Number.isFinite(n) && n >= 0.1 && n !== np.weight) set({ weight: n })
                else setWeight(String(np.weight).replace('.', ','))
              }}
            />
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor={`${id}-d`}>Опис вантажу</Label>
            <Input id={`${id}-d`} value={description} maxLength={100} onChange={(e) => setDescription(e.target.value)} onBlur={() => description.trim() !== np.description && set({ description: description.trim() })} />
          </div>
        </div>
      </ListBox>
    </div>
  )
}

/** Місто й відділення відправки: пишете місто → вибираєте; далі — відділення (номер чи вулиця). */
function NpPlacePicker({ network, np, onPick }) {
  const [editing, setEditing] = useState(!np.senderPointRef)
  const [q, setQ] = useState('')
  const [city, setCity] = useState(np.senderCityRef ? { ref: np.senderCityRef, name: np.senderCityName } : null)
  const [list, setList] = useState([])
  const [busy, setBusy] = useState(false)
  const [fail, setFail] = useState('')
  useEffect(() => {
    if (!editing) return
    const text = q.trim()
    if (!city && text.length < 2) return setList([])
    let alive = true
    setBusy(true)
    const t = setTimeout(async () => {
      try {
        const r = city ? await npWarehouses(network.id, city.ref, text) : await npCities(network.id, text)
        if (alive) {
          setList(city ? r.warehouses : r.cities)
          setFail('')
        }
      } catch (err) {
        if (alive) setFail(err?.message || 'Нова пошта не відповідає')
      } finally {
        if (alive) setBusy(false)
      }
    }, 300)
    return () => {
      alive = false
      clearTimeout(t)
    }
  }, [q, city, editing, network.id])
  if (!editing) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span className="text-sm">
          {np.senderCityName}, {np.senderPointName}
        </span>
        <Button type="button" variant="secondary" size="sm" onClick={() => setEditing(true)}>
          Змінити
        </Button>
      </div>
    )
  }
  return (
    <div className="flex flex-col gap-2">
      {city && (
        <div className="flex items-center justify-between gap-3 text-sm">
          <span>{city.name}</span>
          <Button type="button" variant="secondary" size="sm" onClick={() => (setCity(null), setQ(''), setList([]))}>
            Інше місто
          </Button>
        </div>
      )}
      <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={city ? 'Номер відділення чи вулиця' : 'Місто, наприклад: Лозова'} aria-label={city ? 'Пошук відділення' : 'Пошук міста'} autoComplete="off" />
      {fail && <p className="text-xs text-destructive">{fail}</p>}
      {busy && <p className="text-xs text-muted-foreground">Шукаємо…</p>}
      {list.length > 0 && (
        <ListBox as="ul" className="max-h-64 overflow-y-auto">
          {list.slice(0, 30).map((x) => (
            <li key={x.ref}>
              <button
                type="button"
                className="flex w-full flex-col gap-0.5 px-3 py-2 text-left text-sm outline-none hover:bg-gs-a100 focus-visible:bg-gs-a100"
                onClick={() => {
                  if (!city) {
                    setCity({ ref: x.ref, name: x.name })
                    setQ('')
                    setList([])
                    return
                  }
                  onPick({ senderCityRef: city.ref, senderCityName: city.name, senderPointRef: x.ref, senderPointName: x.name })
                  setEditing(false)
                }}
              >
                <span>{x.name}</span>
                {!city && x.area && <span className="text-xs text-muted-foreground">{x.area} обл. · {x.type}</span>}
              </button>
            </li>
          ))}
        </ListBox>
      )}
    </div>
  )
}

/** Ключі мережі: створити, показати, скопіювати, видалити. */
export function ApiKeys({ network }) {
  const [keys, setKeys] = useState(null)
  const [error, setError] = useState('')
  const [creating, setCreating] = useState(false)
  const load = useCallback(async () => {
    try {
      setKeys((await listApiKeys(network.id)).keys)
      setError('')
    } catch (err) {
      setError(err?.message || 'Не вдалося завантажити ключі')
    }
  }, [network.id])
  useEffect(() => {
    load()
  }, [load])

  return (
    <div className="flex flex-col gap-3">
      <SaveError error={error} />
      {keys === null && !error ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" aria-hidden="true" /> Завантажуємо ключі…
        </p>
      ) : keys?.length ? (
        <ListBox>
          {keys.map((k) => (
            <KeyRow key={k.id} network={network} item={k} onRevoked={load} />
          ))}
        </ListBox>
      ) : (
        keys && (
          <EmptyState icon={KeyRound} title="Ключів ще немає">
            <p className="text-sm text-muted-foreground">Створіть ключ і передайте його тому, хто робить сайт.</p>
          </EmptyState>
        )
      )}
      <Button type="button" variant="secondary" className="self-start" disabled={(keys?.length ?? 0) >= MAX_API_KEYS} onClick={() => setCreating(true)}>
        <Plus aria-hidden="true" />
        Створити ключ
      </Button>
      <CreateKeyDialog
        network={network}
        open={creating}
        onOpenChange={setCreating}
        onCreated={(item) => setKeys((list) => [...(list ?? []), item])}
      />
    </div>
  )
}

const masked = (item) => item.hint

function CopyButton({ text, label }) {
  const [copied, setCopied] = useState(false)
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch {
      // буфер недоступний — текст видно, його можна виділити
    }
  }
  return (
    <Hint label={copied ? 'Скопійовано' : label}>
      <Button type="button" variant="secondary" size="icon" aria-label={label} onClick={copy}>
        {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
      </Button>
    </Hint>
  )
}

function KeyRow({ network, item, onRevoked }) {
  const [shown, setShown] = useState(false)
  const used = item.lastUsedAt ? `Востаннє: ${formatDateTime(item.lastUsedAt)}` : 'Ще не використовувався'
  return (
    <ListRow
      title={item.name}
      description={
        <span className="flex flex-col gap-1">
          <span className="font-mono text-xs break-all text-gs-1000">{shown && item.key ? item.key : masked(item)}</span>
          <span>{used}</span>
        </span>
      }
      end={
        <span className="flex shrink-0 items-center gap-2">
          {item.key && (
            <>
              <Hint label={shown ? 'Сховати' : 'Показати'}>
                <Button type="button" variant="secondary" size="icon" aria-label={shown ? 'Сховати ключ' : 'Показати ключ'} onClick={() => setShown((v) => !v)}>
                  {shown ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
                </Button>
              </Hint>
              <CopyButton text={item.key} label="Скопіювати ключ" />
            </>
          )}
          <ConfirmDeleteButton
            iconOnly
            label={`Видалити ключ «${item.name}»`}
            title={`Видалити ключ «${item.name}»?`}
            description="Сайт з цим ключем одразу перестане отримувати товари. Відновити ключ не можна — лише створити новий."
            errorMessage="Не вдалося. Спробуйте ще раз."
            onDelete={async () => {
              await revokeApiKey(network.id, item.id)
              onRevoked()
            }}
          />
        </span>
      }
    />
  )
}

function CreateKeyDialog({ network, open, onOpenChange, onCreated }) {
  const id = useId()
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [created, setCreated] = useState(null)
  useEffect(() => {
    if (open) {
      setName('Сайт')
      setError('')
      setCreated(null)
    }
  }, [open])
  const submit = async (event) => {
    event.preventDefault()
    if (!name.trim()) return setError('Вкажіть назву, наприклад: «Сайт»')
    setBusy(true)
    setError('')
    try {
      const { item } = await createApiKey(network.id, name.trim())
      setCreated(item)
      onCreated(item)
    } catch (err) {
      setError(err?.message || 'Не вдалося створити ключ')
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{created ? 'Ключ створено' : 'Новий ключ'}</DialogTitle>
        </DialogHeader>
        {created ? (
          <div className="flex flex-col gap-3">
            <p className="text-sm text-muted-foreground">Передайте його тому, хто робить сайт. Ключ можна подивитись і скопіювати тут, на сторінці «Сайт і API».</p>
            <div className="flex items-center gap-2">
              <Input readOnly value={created.key ?? ''} aria-label="Ключ API" className="font-mono text-xs" onFocus={(e) => e.currentTarget.select()} />
              <CopyButton text={created.key ?? ''} label="Скопіювати ключ" />
            </div>
            <DialogFooter>
              <Button type="button" onClick={() => onOpenChange(false)}>
                Готово
              </Button>
            </DialogFooter>
          </div>
        ) : (
          // кнопки — у підвалі вікна (поза формою): «Створити» — form={id}
          <form id={`${id}-form`} onSubmit={submit} className="flex flex-col gap-3">
            <div className="flex flex-col gap-2">
              <Label htmlFor={`${id}-name`} className={cn(error && 'text-destructive')}>
                Назва — для чого ключ
              </Label>
              <Input id={`${id}-name`} value={name} maxLength={60} autoFocus aria-invalid={error ? true : undefined} onChange={(e) => setName(e.target.value)} />
              {error && <p className="text-sm text-destructive">{error}</p>}
            </div>
            <DialogFooter>
              <Button type="button" variant="secondary" onClick={() => onOpenChange(false)}>
                Скасувати
              </Button>
              <Button type="submit" form={`${id}-form`} disabled={busy}>
                {busy && <Loader2 className="animate-spin" aria-hidden="true" />}
                Створити
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  )
}

/** Для програміста: адреса API, документація. */
export function ApiForDeveloper() {
  const base = apiBaseUrl()
  return (
    <div className="flex flex-col gap-3">
      <ListBox>
        <ListRow title="Адреса API" description={<span className="font-mono text-xs break-all text-gs-1000">{base}</span>} end={<CopyButton text={base} label="Скопіювати адресу" />} />
      </ListBox>
      <Button asChild variant="secondary" className="self-start">
        <Link to="/api">
          <BookOpen aria-hidden="true" />
          Документація API
        </Link>
      </Button>
    </div>
  )
}
