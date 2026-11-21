import { useEffect, useId, useMemo, useState, useSyncExternalStore } from 'react'
import { AlertCircle, Building2, Check, Code2, Copy, Eye, EyeOff, Globe, KeyRound, Loader2, Plus, Store, Warehouse } from 'lucide-react'

import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Block, ListBox, ListRow, SwitchRow } from '@/components/list-box'
import { ConfirmDeleteButton } from '@/components/confirm-delete-button'
import { FormField } from '@/components/form-field'
import { Segmented } from '@/components/segmented'
import { groupPath, groupsOf } from '@/lib/discounts'
import { getProductsSnapshot, stockAt, subscribe as subscribeProducts } from '@/lib/products'
import { KEY_RIGHTS, createShopKey, listShopKeys, placesOf, revokeShopKey, saveShop, setShopKeyRights, shopApiBase, shopOf } from '@/lib/shop'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { soloOf } from '@/lib/networks'
import { cn } from '@/lib/utils'

const PRICE_OPTIONS = [
  { value: 'uah', label: 'У гривнях за курсом мережі' },
  { value: 'currency', label: 'У валюті товару' },
]
const RIGHTS_OPTIONS = Object.entries(KEY_RIGHTS).map(([value, label]) => ({ value, label }))

const SHOW_OPTIONS = [
  { value: 'all', label: 'Усі' },
  { value: 'instock', label: 'Лише в наявності' },
  { value: 'groups', label: 'Вибрані групи' },
]
const dateTime = new Intl.DateTimeFormat('uk-UA', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' })
const count = new Intl.NumberFormat('uk-UA')

/** «щойно», «5 хв тому», «вчора, 14:20» — коли ключем востаннє користувались. */
function ago(iso) {
  if (!iso) return 'ще не використовувався'
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000)
  if (s < 90) return 'востаннє щойно'
  if (s < 3600) return `востаннє ${Math.round(s / 60)} хв тому`
  if (s < 86400) return `востаннє ${Math.round(s / 3600)} год тому`
  return `востаннє ${dateTime.format(new Date(iso))}`
}

function Section({ title, hint, children }) {
  return (
    <section className="flex flex-col gap-3">
      <h3 className="text-sm font-medium">
        {title}
        {hint && <span className="font-normal text-muted-foreground"> — {hint}</span>}
      </h3>
      {children}
    </section>
  )
}

/** Кнопка «Копіювати» → «Скопійовано» на 2 с. */
function CopyButton({ text, variant = 'secondary', className }) {
  const [done, setDone] = useState(false)
  return (
    <Button
      type="button"
      variant={variant}
      className={cn('shrink-0', className)}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text)
          setDone(true)
          setTimeout(() => setDone(false), 2000)
        } catch {
          // немає доступу до буфера — текст видно в полі, його можна виділити
        }
      }}
    >
      {done ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
      {done ? 'Скопійовано' : 'Копіювати'}
    </Button>
  )
}

/**
 * Вкладка «Інтернет-магазин» (мережа — група «Продажі»; окремий магазин — у його налаштуваннях; етап 1, 2026-11-21):
 * вимикач → звідки залишки (уся мережа / одна точка; окремий магазин — лише він) → ціни й товари → ключі API →
 * для розробника (адреса API, документація). Усе зберігається одразу.
 */
export function NetworkShopTab({ network }) {
  const id = useId()
  const shop = shopOf(network)
  const solo = soloOf(network)
  const places = placesOf(network)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const products = useSyncExternalStore(subscribeProducts, getProductsSnapshot)
  const mine = useMemo(() => products.filter((p) => p.networkId === network.id), [products, network.id])
  const inStock = (ids) => mine.filter((p) => ids.reduce((sum, placeId) => sum + stockAt(p, placeId), 0) > 0).length
  const groups = groupsOf(network)

  const save = async (patch) => {
    setBusy(true)
    setError('')
    try {
      await saveShop(network.id, patch)
    } catch (err) {
      setError(err?.message || 'Не вдалося зберегти. Спробуйте ще раз.')
    } finally {
      setBusy(false)
    }
  }

  const placeIcon = (p) => (network.warehouses.some((w) => w.id === p.id) ? Warehouse : Store)
  const what = solo ? 'магазину' : 'мережі'

  return (
    <div className="flex flex-col gap-6" aria-busy={busy || undefined}>
      {error && (
        <Alert variant="destructive">
          <AlertCircle aria-hidden="true" />
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      <ListBox>
        <SwitchRow
          id={`${id}-on`}
          icon={Globe}
          label={`Товари ${what} на вашому сайті`}
          description={shop.enabled ? 'Працює: сайт бачить ціни, залишки й фото одразу після змін у касі' : 'Вимкнено: ключі не працюють, сайт товарів не отримує'}
          checked={shop.enabled}
          disabled={busy}
          onChange={(enabled) => save({ enabled })}
        />
      </ListBox>

      <Section title="Залишки на сайті" hint={solo ? undefined : 'звідки сайт бере кількість'}>
        {solo ? (
          <ListBox>
            <ListRow
              icon={placeIcon(solo.item)}
              title={`Лише ${solo.kind === 'warehouses' ? 'цей склад' : 'цей магазин'}`}
              description={`Сайт показує кількість у «${solo.item.name}»`}
              end={<span className="shrink-0 text-xs text-muted-foreground tabular-nums">{count.format(inStock([solo.item.id]))} в наявності</span>}
            />
          </ListBox>
        ) : (
          <div role="radiogroup" aria-label="Звідки сайт бере кількість" className="flex flex-col overflow-hidden rounded-[24px] bg-card text-card-foreground shadow-sm ring-1 ring-foreground/5 divide-y dark:ring-foreground/10">
            {[{ id: 'all', name: 'Уся мережа', sub: 'Сума всіх точок · нові магазини й склади — автоматично', icon: Building2, ids: places.map((p) => p.id) }, ...places.map((p) => ({ id: p.id, name: p.name, sub: `Лише залишок ${network.warehouses.some((w) => w.id === p.id) ? 'цього складу' : 'цього магазину'}`, icon: placeIcon(p), ids: [p.id] }))].map((option) => {
              const on = shop.stockFrom === option.id
              return (
                <button
                  key={option.id}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  disabled={busy}
                  onClick={() => !on && save({ stockFrom: option.id })}
                  className={cn('flex w-full items-center gap-4 px-5 py-3 text-left outline-none transition-colors hover:bg-accent/50 focus-visible:bg-accent/50', on && 'bg-accent/40')}
                >
                  <span aria-hidden="true" className={cn('relative size-4 shrink-0 rounded-full bg-input', on && 'bg-primary after:absolute after:inset-[5px] after:rounded-full after:bg-primary-foreground')} />
                  <option.icon className="size-4.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                  <span className="flex min-w-0 flex-1 flex-col gap-1">
                    <span className="text-sm font-medium">{option.name}</span>
                    <span className="text-xs text-muted-foreground">{option.sub}</span>
                  </span>
                  <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{count.format(inStock(option.ids))} в наявності</span>
                </button>
              )
            })}
          </div>
        )}
      </Section>

      <Section title="Ціни й товари">
        <Block as="div">
          <Segmented label="Ціна на сайті" showLabel options={PRICE_OPTIONS} value={shop.price} disabled={busy} onChange={(price) => save({ price })} />
          <Segmented label="Які товари показувати" showLabel options={SHOW_OPTIONS} value={shop.show} disabled={busy} onChange={(show) => save({ show })} />
          {shop.show === 'groups' &&
            (groups.length ? (
              <ul className="flex flex-col gap-1" aria-label="Групи для сайту">
                {groups.map((g) => {
                  const boxId = `${id}-g-${g.id}`
                  const checked = shop.groups.includes(g.id)
                  return (
                    <li key={g.id}>
                      <label htmlFor={boxId} className="flex min-h-8 cursor-pointer items-center gap-2 rounded-full px-2 text-sm hover:bg-accent">
                        <span className="relative flex size-4 shrink-0 items-center justify-center">
                          <input
                            id={boxId}
                            type="checkbox"
                            checked={checked}
                            disabled={busy}
                            onChange={(e) => save({ groups: e.target.checked ? [...shop.groups, g.id] : shop.groups.filter((x) => x !== g.id) })}
                            className="peer size-4 cursor-pointer appearance-none rounded-[6px] bg-input outline-none dark:bg-input/30 checked:bg-primary focus-visible:ring-[3px] focus-visible:ring-ring/50"
                          />
                          <Check className="pointer-events-none absolute hidden size-3 stroke-[3] text-primary-foreground peer-checked:block" aria-hidden="true" />
                        </span>
                        <span className="min-w-0 truncate">{groupPath(groups, g.id)}</span>
                      </label>
                    </li>
                  )
                })}
              </ul>
            ) : (
              <p className="text-sm text-muted-foreground">Груп товарів ще немає — створіть їх на сторінці «Товари» → «Групи».</p>
            ))}
        </Block>
      </Section>

      {!solo && network.stores.length > 1 && (
        <Section title="Замовлення з сайту" hint="хто збирає нове замовлення">
          <Block as="div">
            <FormField id={`${id}-order-store`} label="Магазин">
              {(fieldProps) => (
                <Select value={shop.orderStore} disabled={busy} onValueChange={(orderStore) => save({ orderStore })}>
                  <SelectTrigger {...fieldProps} className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="auto">Автоматично — де найбільше товару із замовлення</SelectItem>
                    {network.stores.map((s) => (
                      <SelectItem key={s.id} value={s.id}>
                        {s.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            </FormField>
            <p className="text-xs text-muted-foreground">Замовлення приходять на сторінку «Замовлення» мережі. Магазин можна змінити в самому замовленні.</p>
          </Block>
        </Section>
      )}

      <ShopKeys network={network} />

      <Section title="Для розробника сайту">
        <Block as="div">
          <FormField id={`${id}-api`} label="Адреса API">
            {(fieldProps) => (
              <div className="flex gap-2">
                <Input {...fieldProps} readOnly value={shopApiBase()} className="font-mono text-xs" onFocus={(e) => e.target.select()} />
                <CopyButton text={shopApiBase()} />
              </div>
            )}
          </FormField>
          <div className="flex flex-wrap gap-2">
            <ApiDocs />
          </div>
        </Block>
      </Section>
    </div>
  )
}

/**
 * Ключ під назвою: прихований («ebx_live_••••7Qk2»), «Показати» — повністю, «Копіювати» — завжди (рішення власника 2026-11-21).
 * Ключ, створений до оновлення, сервер запам’ятає з першого ж запиту сайту — до того видно лише підказку.
 */
function KeyField({ item }) {
  const [shown, setShown] = useState(false)
  if (!item.key) {
    return <p className="text-xs text-muted-foreground">Повний ключ з’явиться тут після першого запиту сайту з ним ({item.hint})</p>
  }
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Input readOnly value={shown ? item.key : item.hint} aria-label={`Ключ «${item.name}»`} className="min-w-0 flex-1 font-mono text-xs" onFocus={(e) => shown && e.target.select()} />
      <Button type="button" variant="secondary" className="shrink-0" onClick={() => setShown((v) => !v)} aria-pressed={shown}>
        {shown ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
        {shown ? 'Сховати' : 'Показати'}
      </Button>
      <CopyButton text={item.key} />
    </div>
  )
}

/** Права ключа: «Лише каталог» ↔ «Каталог, замовлення й бонуси» — одразу, сайт працює з тим самим ключем. */
function KeyRights({ network, item, onChange }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const change = async (rights) => {
    setBusy(true)
    setError('')
    try {
      onChange((await setShopKeyRights(network.id, item.id, rights)).item)
    } catch (err) {
      setError(err?.message || 'Не вдалося змінити права')
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="flex flex-col gap-1">
      <Segmented label={`Права ключа «${item.name}»`} options={RIGHTS_OPTIONS} value={KEY_RIGHTS[item.rights] ? item.rights : 'catalog'} disabled={busy} onChange={change} />
      {error && <p className="text-xs text-destructive">{error}</p>}
    </div>
  )
}

/** Ключі доступу: список (назва · права · коли створено · востаннє) → «Відкликати»; «Створити ключ» — вікно, ключ показуємо один раз. */
function ShopKeys({ network }) {
  const [keys, setKeys] = useState(null)
  const [error, setError] = useState('')
  const [creating, setCreating] = useState(false)

  useEffect(() => {
    let alive = true
    listShopKeys(network.id)
      .then((list) => alive && setKeys(list))
      .catch((err) => alive && (setKeys([]), setError(err?.message || 'Не вдалося завантажити ключі')))
    return () => {
      alive = false
    }
  }, [network.id])

  return (
    <Section title="Ключі доступу">
      {error && (
        <Alert variant="destructive">
          <AlertCircle aria-hidden="true" />
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      <ListBox>
        {keys == null && (
          <div className="flex items-center gap-2 px-5 py-4 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" aria-hidden="true" />
            Завантажуємо ключі…
          </div>
        )}
        {keys?.map((k) => (
          <ListRow
            key={k.id}
            icon={KeyRound}
            title={k.name}
            description={`${KEY_RIGHTS[k.rights] ?? KEY_RIGHTS.catalog} · створено ${dateTime.format(new Date(k.createdAt))} · ${ago(k.lastUsedAt)}`}
            end={
              <span className="flex shrink-0 items-center gap-2">
                <ConfirmDeleteButton
                  label="Відкликати"
                  title={`Відкликати ключ «${k.name}»?`}
                  description="Сайт, що використовує цей ключ, одразу перестане отримувати товари. Цю дію не можна скасувати."
                  confirmText="Відкликати"
                  errorMessage="Не вдалося відкликати ключ. Спробуйте ще раз."
                  onDelete={() => revokeShopKey(network.id, k.id)}
                  onDeleted={() => setKeys((list) => list.filter((x) => x.id !== k.id))}
                />
              </span>
            }
          >
            <KeyField item={k} />
            <KeyRights network={network} item={k} onChange={(item) => setKeys((list) => list.map((x) => (x.id === item.id ? item : x)))} />
          </ListRow>
        ))}
        <ListRow as="button" icon={Plus} title="Створити ключ" description="Для сайту, маркетплейсу чи свого застосунку" aria-haspopup="dialog" onClick={() => setCreating(true)} />
      </ListBox>
      <CreateKeyDialog network={network} open={creating} onOpenChange={setCreating} onCreated={(item) => setKeys((list) => [...(list ?? []), item])} />
    </Section>
  )
}

function CreateKeyDialog({ network, open, onOpenChange, onCreated }) {
  const id = useId()
  const [name, setName] = useState('')
  const [rights, setRights] = useState('catalog+orders')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [created, setCreated] = useState(null)

  const close = (value) => {
    onOpenChange(value)
    if (!value) {
      setName('')
      setError('')
      setCreated(null)
    }
  }
  const submit = async (event) => {
    event.preventDefault()
    if (!name.trim()) return setError('Вкажіть назву, напр. «Сайт kavarni.com.ua»')
    setBusy(true)
    setError('')
    try {
      const result = await createShopKey(network.id, name.trim(), rights)
      setCreated(result.key)
      onCreated(result.item)
    } catch (err) {
      setError(err?.message || 'Не вдалося створити ключ. Спробуйте ще раз.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{created ? 'Ключ створено' : 'Новий ключ'}</DialogTitle>
        </DialogHeader>
        {created ? (
          <>
            <Block as="div">
              <p className="text-sm font-medium">Ключ готовий — скопіюйте його в налаштування сайту</p>
              <div className="flex gap-2">
                <Input readOnly value={created} className="font-mono text-xs" aria-label="Ключ API" onFocus={(e) => e.target.select()} />
                <CopyButton text={created} variant="default" />
              </div>
              <p className="text-xs text-muted-foreground">Його завжди можна подивитись і скопіювати тут, у «Ключі доступу». Потрапив до чужих — відкличте й створіть новий.</p>
            </Block>
            <DialogFooter>
              <Button type="button" onClick={() => close(false)}>
                Готово
              </Button>
            </DialogFooter>
          </>
        ) : (
          <form id={`${id}-form`} onSubmit={submit} className="flex flex-col gap-4">
            <FormField id={`${id}-name`} label="Назва" error={error}>
              {(fieldProps) => <Input {...fieldProps} value={name} onChange={(e) => setName(e.target.value)} placeholder="Сайт kavarni.com.ua" maxLength={80} autoComplete="off" />}
            </FormField>
            <Segmented label="Права ключа" showLabel options={RIGHTS_OPTIONS} value={rights} onChange={setRights} />
            <p className="text-xs text-muted-foreground">
              {rights === 'catalog' ? 'Сайт бачить товари, ціни, залишки й фото.' : 'Сайт бачить каталог, надсилає замовлення (сторінка «Замовлення») і бачить бонуси покупців.'}
            </p>
            <DialogFooter>
              <Button type="submit" form={`${id}-form`} disabled={busy}>
                {busy && <Loader2 className="animate-spin" aria-hidden="true" />}
                Створити ключ
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  )
}

const CODE = 'rounded-[24px] bg-muted/60 px-5 py-4 font-mono text-xs leading-relaxed whitespace-pre-wrap break-all'

/** «Документація API» — коротко, з прикладами (для розробника сайту). */
function ApiDocs() {
  const [open, setOpen] = useState(false)
  const base = shopApiBase()
  return (
    <>
      <Button type="button" variant="secondary" onClick={() => setOpen(true)} aria-haspopup="dialog">
        <Code2 aria-hidden="true" />
        Документація API
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Документація API</DialogTitle>
          </DialogHeader>
          <div className="flex flex-col gap-6 text-sm">
            <Section title="Як підключити">
              <p className="text-muted-foreground">
                Кожен запит — з ключем у заголовку. Ключ тримайте на сервері сайту, не в коді сторінки. Відповіді — JSON (стискаються gzip).
              </p>
              <pre className={CODE}>{`Authorization: Bearer ebx_live_…`}</pre>
            </Section>
            <Section title="1. Увесь каталог — при першому запуску">
              <pre className={CODE}>{`GET ${base}/catalog

{ "network": { "id", "name" },
  "settings": { "stockFrom": { "type": "network" | "place", "name" }, "price": "uah", "show": "all" },
  "items": [ { "id", "name", "sku", "code", "unit",
               "group": { "id", "path" },
               "price": { "amount": 2580.00, "currency": "UAH" },
               "stock": 13,
               "photos": [ "https://…/api/photos/…" ],
               "variant": { "groupId", "base", "options": [ { "name": "Колір", "value": "Чорний" } ] } } ],
  "cursor": 18452 }`}</pre>
            </Section>
            <Section title="2. Лише змінене — кожні кілька секунд">
              <pre className={CODE}>{`GET ${base}/changes?since=18452

{ "items": [ …змінені товари… ], "removed": [ "id", … ], "cursor": 18460 }
{ "resync": true, "cursor": … }   ← змінились налаштування: візьміть /catalog заново`}</pre>
              <p className="text-muted-foreground">
                Сайт тримає свою копію каталогу й показує сторінки з неї — миттєво, без запитів до EBox. Продаж на касі, прихід, нова ціна чи фото
                з’являються в /changes одразу. Ліміт — 60 запитів за 10 секунд на ключ.
              </p>
            </Section>
            <Section title="3. Замовлення — ключ «Каталог, замовлення й бонуси»">
              <pre className={CODE}>{`POST ${base}/orders
{ "customer": { "name": "Олена", "phone": "+380671234567" },
  "lines": [ { "id": "<id товару>", "qty": 2 } ],
  "delivery": "Нова пошта, Лозова, відділення 1",
  "comment": "…", "useBonus": true, "externalId": "site-1042" }

→ { "id", "number": 17, "status": "new", "statusText": "Нове", "total": 640,
    "lines": [ … ], "missing": [ ], "bonus": { "willAccrue": 32 } }

GET ${base}/orders/<id>   → стан: new · accepted · done · cancelled`}</pre>
              <p className="text-muted-foreground">
                Ціни бере EBox (як у каталозі), не сайт. Замовлення одразу резервує товар — сайт бачить залишок мінус резерв. Магазин приймає його на
                сторінці «Замовлення» і продає на касі звичайним чеком (бонуси — за правилами каси). Повтор із тим самим externalId не задвоює.
              </p>
            </Section>
            <Section title="4. Бонуси покупця">
              <pre className={CODE}>{`GET ${base}/bonus?phone=0671234567
→ { "program": { "enabled": true, "type": "percent", "percent": 5, … }, "customer": true, "balance": 37.5 }`}</pre>
              <p className="text-muted-foreground">Показуйте бонуси лише після перевірки номера (код у SMS) — інакше будь-хто побачить чужі. Програма бонусів — і в /catalog → settings.bonus.</p>
            </Section>
            <Section title="Приклад (Node.js)">
              <pre className={CODE}>{`const api = (path) => fetch('${base}' + path, {
  headers: { Authorization: 'Bearer ' + process.env.EBOX_KEY },
}).then((r) => r.json())

let { items, cursor } = await api('/catalog')
setInterval(async () => {
  const ch = await api('/changes?since=' + cursor)
  if (ch.resync) ({ items, cursor } = await api('/catalog'))
  else { /* оновити ch.items, прибрати ch.removed */ cursor = ch.cursor }
}, 3000)`}</pre>
            </Section>
          </div>
        </DialogContent>
      </Dialog>
    </>
  )
}
