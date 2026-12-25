// ТИМЧАСОВО: макети «Етикетки з ваг» для вибору власником (не комітити)
// ?v=a|b|c — варіант, &s=2 — другий екран.
//   A «Працює одразу»: 1 — каса з ваговим рядком; 2 — «Налаштування › Ваги» (префікс, що в коді, живий приклад).
//   B «Навчити по етикетці»: 1 — «Ваги»: відскануйте етикетку → розбір → «Так, зберегти»; 2 — каса.
//   C «Ваги + вивантаження»: 1 — «Товари», лише вагові, стовпець «Код для ваг», «Вивантажити на ваги»; 2 — каса.
import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import {
  Archive,
  ArrowRight,
  BadgePercent,
  Banknote,
  Check,
  ChevronDown,
  ChevronRight,
  CreditCard,
  Download,
  FileSpreadsheet,
  Plus,
  ScanBarcode,
  Search,
  Trash2,
  Undo2,
  Weight,
  X,
} from 'lucide-react'

import { ActionRow, FormBox, SettingRow } from '@/components/list-box'
import { PAGE } from '@/components/networks/settings-blocks'
import { SettingsHeader } from '@/components/networks/settings-header'
import { PageHeader } from '@/components/page'
import { Pill, PillRow, PILL, PILL_ON } from '@/components/pill'
import { ProductThumb } from '@/components/product-thumb'
import { QuantityStepper } from '@/components/quantity-stepper'
import { Segmented } from '@/components/segmented'
import { StockBadge } from '@/components/stock-badge'
import { SidePanel, StoreLayout } from '@/components/store/side-panel'
import { TABLE_FRAME } from '@/components/table-frame'
import { AddonButton, AddonField, AddonInput } from '@/components/addon-field'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Hint, TooltipProvider } from '@/components/ui/tooltip'
import { useWideScreen } from '@/hooks/use-media-query'
import { cn } from '@/lib/utils'

const uah = (n) => `${n.toLocaleString('uk-UA', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ₴`
const kg = (n) => n.toLocaleString('uk-UA', { minimumFractionDigits: 3, maximumFractionDigits: 3 })
const noop = () => {}

/* ── Дані (вигадані) ── */
const P = {
  bread: { id: 'bread', name: 'Хліб Український', sku: '1021', code: '4820000710214', unit: 'шт', stock: '24 шт', price: 32.5 },
  kovb: { id: 'kovb', name: 'Ковбаса Лікарська', sku: '3105', plu: '00123', group: 'Ковбаси', unit: 'кг', stock: '4,820 кг', price: 289, weighed: true },
  milk: { id: 'milk', name: 'Молоко 2,5% 900 г', sku: '2040', code: '4820003020405', unit: 'шт', stock: '38 шт', price: 41.9 },
  gouda: { id: 'gouda', name: 'Сир Гауда', sku: '3301', plu: '00087', group: 'Сири', unit: 'кг', stock: '2,140 кг', price: 310, weighed: true },
  banana: { id: 'banana', name: 'Банани', sku: '5012', plu: '00201', group: 'Овочі й фрукти', unit: 'кг', stock: '18,600 кг', price: 64.9, weighed: true },
  eggs: { id: 'eggs', name: 'Яйця курячі С1, 10 шт', sku: '1300', code: '4820001113001', unit: 'шт', stock: '3 шт', state: 'low', price: 62 },
  salo: { id: 'salo', name: 'Сало солоне з часником', sku: '3140', plu: '00145', group: 'Ковбаси', unit: 'кг', stock: '1,250 кг', price: 219, weighed: true },
  tomato: { id: 'tomato', name: 'Помідори рожеві', sku: '5030', plu: '00212', group: 'Овочі й фрукти', unit: 'кг', stock: '0,850 кг', state: 'low', price: 89.9, weighed: true },
  brauns: { id: 'brauns', name: 'Ковбаса сирокопчена «Брауншвейзька» вищого ґатунку, нарізка з вітрини', sku: '3122', plu: '00131', group: 'Ковбаси', unit: 'кг', stock: '0 кг', state: 'out', price: 612.5, weighed: true },
  cheeseR: { id: 'cheeseR', name: 'Сир «Російський» 50%', sku: '3305', plu: '00091', group: 'Сири', unit: 'кг', stock: '3,400 кг', price: 268, weighed: true },
}
const TILL = [P.bread, P.kovb, P.milk, P.gouda, P.banana, P.eggs, P.salo]
const LINES = [
  { p: P.bread, q: 1 },
  { p: P.kovb, q: 0.456, dup: true },
  { p: P.milk, q: 2 },
  { p: P.gouda, q: 0.512 },
]
const sumOf = (l) => Math.round(l.p.price * l.q * 100) / 100
const TOTAL = Math.round(LINES.reduce((a, l) => a + sumOf(l), 0) * 100) / 100
const inCart = (id) => LINES.find((l) => l.p.id === id)?.q ?? 0

/* EAN-13: контрольна цифра */
function check(d12) {
  const s = [...d12].reduce((a, c, i) => a + Number(c) * (i % 2 ? 3 : 1), 0)
  return String((10 - (s % 10)) % 10)
}
const label = (prefix, plu, value) => {
  const d12 = `${prefix}${plu}${value}`
  return d12 + check(d12)
}

/* ── Спільне: мітка «ваги» і поле ваги в кошику ── */
function ScaleMark() {
  return (
    <span className="inline-flex items-center gap-1 align-middle text-muted-foreground">
      <Weight aria-hidden="true" className="size-3.5" />
      ваги
    </span>
  )
}

/** Вага з етикетки — не змінюється кнопками «− +»: поле лише показує її. */
function WeightBox({ q }) {
  return (
    <div className="flex items-center gap-2">
      <Hint label="Вага з етикетки">
        <span className="flex h-10 w-32 items-center justify-center gap-2 rounded-md bg-gs-field text-sm font-medium tabular-nums pointer-coarse:w-36">
          <Weight aria-hidden="true" className="size-4 text-muted-foreground" />
          {kg(q)}
        </span>
      </Hint>
      <span className="-translate-y-0.5 text-sm text-muted-foreground">кг</span>
    </div>
  )
}

function CartLine({ line, codeNote = false }) {
  const { p, q, dup } = line
  return (
    <li className="flex flex-col gap-2">
      <div className="flex items-start gap-3">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="text-sm font-medium break-words">{p.name}</span>
          <span className="text-xs text-muted-foreground tabular-nums">
            {p.weighed ? `${uah(p.price)} × ${kg(q)} кг` : `${uah(p.price)} × ${q} шт`}
            {p.weighed && (
              <>
                {' · '}
                <ScaleMark />
                {codeNote && ` · код ${p.plu}`}
              </>
            )}
          </span>
          {dup && (
            <span className="text-xs font-medium text-gs-amber-fg">
              Цю етикетку вже додано ·{' '}
              <Button variant="link" type="button" className="text-xs font-medium text-gs-amber-fg underline underline-offset-2">
                Додати ще раз
              </Button>
            </span>
          )}
        </div>
        <Hint label="Прибрати">
          <Button type="button" variant="secondary" size="icon-sm" className="shrink-0" aria-label={`Прибрати «${p.name}» з кошика`}>
            <X aria-hidden="true" />
          </Button>
        </Hint>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        {p.weighed ? (
          <WeightBox q={q} />
        ) : (
          <QuantityStepper label={p.name} text={String(q)} unit="шт" onDec={noop} onInc={noop} decDisabled={q <= 1} />
        )}
        <span className="ml-auto text-sm font-semibold whitespace-nowrap tabular-nums">{uah(sumOf(line))}</span>
      </div>
    </li>
  )
}

function CartFooter() {
  return (
    <>
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-medium">Разом</span>
        <span className="text-2xl leading-none font-bold tracking-tight whitespace-nowrap tabular-nums">{uah(TOTAL)}</span>
      </div>
      <Button variant="secondary" type="button" className="w-full">
        <BadgePercent aria-hidden="true" className="text-gs-green-fg" />
        <span className="min-w-0 flex-1 truncate text-left">Знижка на чек</span>
        <span className="font-normal text-muted-foreground">Додати</span>
        <ChevronRight aria-hidden="true" className="text-muted-foreground" />
      </Button>
      <div className="flex gap-3">
        <Button type="button" variant="outline" size="lg">
          <Archive aria-hidden="true" />
          Відкласти
        </Button>
        <Button type="button" className="h-10 min-w-0 flex-1 text-base">
          Провести оплату
          <ArrowRight aria-hidden="true" />
        </Button>
      </div>
    </>
  )
}

/** Пошук каси (як SearchField: значок ліворуч, поле 40px) — без сканера, щоб макет нічого не ловив. */
function MockSearch({ className, placeholder = 'Пошук за назвою, артикулом або штрихкодом — Enter' }) {
  return (
    <div className={cn('relative min-w-0', className)}>
      <Search aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3 z-10 size-4 -translate-y-1/2 text-muted-foreground" />
      <Input type="search" placeholder={placeholder} aria-label="Пошук товару" className="pl-9" readOnly />
    </div>
  )
}

function DeskPill() {
  return (
    <div className="flex min-w-0 items-center gap-3">
      <div className="flex min-w-0 flex-1 gap-3">
        <span className={cn(PILL, PILL_ON)}>
          Стіл 1 · Коваль О. · 4
          <ChevronDown aria-hidden="true" />
        </span>
      </div>
      <Hint label="Новий стіл">
        <Button type="button" variant="secondary" size="icon" aria-label="Новий стіл">
          <Plus aria-hidden="true" />
        </Button>
      </Hint>
    </div>
  )
}

function AddCell({ p }) {
  const taken = inCart(p.id)
  return (
    <span
      className={cn(
        'ml-auto flex h-10 w-fit min-w-10 items-center justify-center rounded-md px-1.5 text-sm font-semibold tabular-nums',
        taken ? 'accent-fill text-gs-accent-fg' : 'text-gs-accent-ink hover:bg-gs-accent/20'
      )}
    >
      {taken ? (p.weighed ? kg(taken) : taken) : <Plus aria-hidden="true" className="size-4" />}
    </span>
  )
}

/* ── Каса: товари ліворуч, кошик праворуч (телефон — кошик відкритий з нижньої смуги) ── */
function TillScreen({ codeNote = false }) {
  const wide = useWideScreen()
  const cart = (
    <SidePanel
      open
      onOpenChange={noop}
      title="Кошик"
      closable={false}
      actions={
        <>
          <Hint label="Очистити кошик">
            <Button type="button" variant="secondary" size="icon" aria-label="Очистити кошик">
              <Trash2 aria-hidden="true" />
            </Button>
          </Hint>
          <Hint label="Відкладені кошики">
            <Button type="button" variant="secondary" size="icon" aria-label="Відкладені кошики">
              <Archive aria-hidden="true" />
            </Button>
          </Hint>
        </>
      }
      footer={<CartFooter />}
    >
      <ul className="flex flex-col gap-3" aria-label="Товари в кошику">
        {LINES.map((l) => (
          <CartLine key={l.p.id} line={l} codeNote={codeNote} />
        ))}
      </ul>
    </SidePanel>
  )
  return (
    <StoreLayout hasPanel panel={cart}>
      <PageHeader title="Каса" />
      <div className={cn('flex items-center gap-3', wide && 'flex-wrap')}>
        <MockSearch className={wide ? 'min-w-64 flex-1' : 'flex-1'} placeholder={wide ? undefined : 'Пошук за назвою, артикулом'} />
        <Hint label="Термінал">
          <Button type="button" variant="secondary" size="icon" aria-label="Термінал">
            <CreditCard aria-hidden="true" />
          </Button>
        </Hint>
        {wide ? (
          <div className="flex shrink-0 items-center gap-3 lg:ml-auto">
            <Button type="button" variant="secondary">
              <Undo2 aria-hidden="true" />
              Повернення
            </Button>
            <Button type="button" variant="secondary" className="min-w-48 justify-between">
              <span className="flex min-w-0 items-center gap-2">
                <span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-gs-green" />
                Зміна відкрита
              </span>
              <ChevronDown aria-hidden="true" />
            </Button>
          </div>
        ) : (
          <Button type="button" variant="secondary" size="icon" aria-label="Повернення">
            <Undo2 aria-hidden="true" />
          </Button>
        )}
      </div>
      <DeskPill />
      {wide && (
        <div className={TABLE_FRAME}>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead data-align="start">Товар</TableHead>
                <TableHead>Залишок</TableHead>
                <TableHead className="text-right">Ціна</TableHead>
                <TableHead className="w-16">
                  <span className="sr-only">У кошик</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {TILL.map((p) => (
                <TableRow key={p.id} className="cursor-pointer">
                  <TableCell data-align="start" className="min-w-56 whitespace-normal">
                    <span className="flex items-center gap-3">
                      <ProductThumb product={p} />
                      <span className="flex min-w-0 flex-col gap-0.5">
                        <span className="line-clamp-2 font-medium">{p.name}</span>
                        <span className="truncate text-xs text-muted-foreground">
                          Арт. {p.sku} · {p.weighed ? `ваговий · код ${p.plu}` : p.code}
                        </span>
                      </span>
                    </span>
                  </TableCell>
                  <TableCell>
                    <StockBadge state={p.state ?? 'ok'} text={p.stock} />
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    <span className="flex flex-col items-end gap-1">
                      <span className="font-semibold">{uah(p.price)}</span>
                      {p.weighed && <span className="text-xs text-muted-foreground">за кг</span>}
                    </span>
                  </TableCell>
                  <TableCell className="w-16">
                    <AddCell p={p} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </StoreLayout>
  )
}

/* ── Розібрана етикетка: 4 групи цифр, під кожною — що це ── */
function CodeGroups({ groups }) {
  return (
    <div className="flex flex-wrap items-start gap-2" aria-label="Розбір етикетки">
      {groups.map((g) => (
        <div key={g.label} className="flex flex-col items-stretch gap-1">
          <span className="flex h-10 min-w-10 items-center justify-center rounded-md bg-gs-field px-3 text-base font-semibold tracking-[0.12em] tabular-nums">
            {g.digits}
          </span>
          <span className="text-center text-xs whitespace-nowrap text-muted-foreground">{g.label}</span>
        </div>
      ))}
    </div>
  )
}

/** Як рядок потрапить у кошик: фото → назва, «ціна × вага» → сума. */
function CartPreview({ p, q }) {
  return (
    <div className="flex items-center gap-3">
      <ProductThumb product={p} />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="truncate text-sm font-medium">{p.name}</span>
        <span className="text-xs text-muted-foreground tabular-nums">
          {uah(p.price)} × {kg(q)} кг = <span className="font-semibold text-gs-1000">{uah(Math.round(p.price * q * 100) / 100)}</span>
        </span>
      </span>
    </div>
  )
}

const CRUMBS = [{ label: 'Налаштування', onClick: noop }, { label: 'Ваги' }]

/* ── A, екран 2: «Налаштування › Ваги» — префікс, що в коді, живий приклад ── */
function SettingsA() {
  const [prefix, setPrefix] = useState('22')
  const [mode, setMode] = useState('weight')
  const p = P.kovb
  const q = 0.456
  const value = mode === 'weight' ? '00456' : String(Math.round(p.price * q * 100)).padStart(5, '0')
  const pre = /^\d{2}$/.test(prefix) ? prefix : '22'
  const code = label(pre, p.plu, value)
  return (
    <div className={PAGE}>
      <SettingsHeader title="Ваги" crumbs={CRUMBS} text="Етикетки з ваг каса читає сама. Змінюйте, лише якщо ваги налаштовані інакше." />
      <FormBox>
        <SettingRow
          label="Префікс"
          htmlFor="scales-prefix"
          inline
          control={
            <Input
              id="scales-prefix"
              value={prefix}
              onChange={(e) => setPrefix(e.target.value.replace(/\D/g, '').slice(0, 2))}
              inputMode="numeric"
              className="w-24 text-center tabular-nums"
            />
          }
          hint="Перші дві цифри етикетки — як у налаштуваннях ваг. 20 і 21 зайняті кодами EBox."
        />
        <SettingRow
          label="Що в коді"
          control={
            <Segmented
              label="Що в коді"
              stretch={false}
              value={mode}
              onChange={setMode}
              options={[
                { value: 'weight', label: 'Вага', icon: Weight },
                { value: 'price', label: 'Ціна', icon: Banknote },
              ]}
            />
          }
          hint={mode === 'weight' ? 'Вага в грамах — ціну рахує каса.' : 'Ціна в копійках — вагу рахує каса.'}
        />
        <SettingRow
          label="Приклад"
          control={
            <div className="flex flex-col gap-3">
              <CodeGroups
                groups={[
                  { digits: pre, label: 'префікс' },
                  { digits: p.plu, label: 'код товару' },
                  { digits: value, label: mode === 'weight' ? 'вага, г' : 'ціна, коп.' },
                  { digits: code.slice(-1), label: 'контроль' },
                ]}
              />
              <CartPreview p={p} q={q} />
            </div>
          }
          hint={`Так каса прочитає етикетку ${code}.`}
        />
        <ActionRow inline>
          <Button type="button">Зберегти</Button>
        </ActionRow>
      </FormBox>
    </div>
  )
}

/* ── B, екран 1: «Ваги» — навчити касу однією етикеткою ── */
function SettingsB() {
  const p = P.gouda
  const q = 0.512
  const code = label('22', p.plu, '00512')
  return (
    <div className={PAGE}>
      <SettingsHeader title="Ваги" crumbs={CRUMBS} text="Зважте будь-який товар і відскануйте наліпку — каса сама зрозуміє, як читати етикетки." />
      <FormBox>
        <SettingRow
          label="Етикетка з ваг"
          htmlFor="scales-label"
          control={
            <AddonField>
              <AddonInput id="scales-label" defaultValue={code} inputMode="numeric" className="tracking-wider tabular-nums" />
              <Hint label="Сканувати камерою">
                <AddonButton aria-label="Сканувати камерою">
                  <ScanBarcode aria-hidden="true" />
                </AddonButton>
              </Hint>
            </AddonField>
          }
          hint="Сканером каси або камерою телефона."
        />
        <SettingRow
          label="Що в етикетці"
          control={
            <div className="flex flex-col gap-3">
              <CodeGroups
                groups={[
                  { digits: '22', label: 'префікс' },
                  { digits: p.plu, label: 'код товару' },
                  { digits: '00512', label: 'вага, г' },
                  { digits: code.slice(-1), label: 'контроль' },
                ]}
              />
              <p className="flex items-start gap-2 text-sm">
                <Check aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-gs-green-fg" />
                <span>
                  Знайдено: <span className="font-medium">{p.name}</span> · <span className="whitespace-nowrap tabular-nums">{kg(q)} кг</span> · <span className="whitespace-nowrap tabular-nums">{uah(Math.round(p.price * q * 100) / 100)}</span> — правильно?
                </span>
              </p>
            </div>
          }
        />
        <ActionRow inline>
          <Button type="button" variant="secondary">
            Ні, налаштувати вручну
          </Button>
          <Button type="button">Так, зберегти</Button>
        </ActionRow>
      </FormBox>
    </div>
  )
}

/* ── C, екран 1: «Товари» — лише вагові, «Код для ваг», «Вивантажити на ваги» ── */
const WEIGHED = [P.kovb, P.brauns, P.salo, P.gouda, P.cheeseR, P.banana, P.tomato]

function ProductsC() {
  const wide = useWideScreen()
  const exportButton = (
    <Button type="button" variant="secondary" className={cn(!wide && 'w-full')}>
      <Download aria-hidden="true" />
      Вивантажити на ваги
    </Button>
  )
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <PageHeader title="Товари" />
      <div className="flex flex-wrap items-center gap-3">
        <MockSearch className={wide ? 'min-w-80 flex-1' : 'w-full'} placeholder={wide ? undefined : 'Пошук за назвою, артикулом'} />
        <div className="ml-auto flex flex-wrap justify-end gap-3 max-sm:w-full max-sm:flex-nowrap max-sm:[&>*]:flex-1">
          <Button type="button" variant="secondary">
            <FileSpreadsheet aria-hidden="true" />
            Excel
            <ChevronDown aria-hidden="true" />
          </Button>
          <Button type="button">
            <Plus aria-hidden="true" />
            Додати товар
          </Button>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <PillRow label="Товари" className="min-w-0 flex-1">
          <Pill>Усі · 248</Pill>
          <Pill selected>
            <Weight aria-hidden="true" />
            Вагові · {WEIGHED.length}
          </Pill>
          <Pill>Ковбаси</Pill>
          <Pill>Сири</Pill>
          <Pill>Овочі й фрукти</Pill>
        </PillRow>
        {wide && exportButton}
      </div>
      {!wide && exportButton}
      {wide ? (
        <div className={TABLE_FRAME}>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead data-align="start">Товар</TableHead>
                <TableHead>Код для ваг</TableHead>
                <TableHead>Ціна за кг</TableHead>
                <TableHead>Залишок</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {WEIGHED.map((p) => (
                <TableRow key={p.id} className="cursor-pointer">
                  <TableCell data-align="start" className="min-w-56 whitespace-normal">
                    <span className="flex items-center gap-3">
                      <ProductThumb product={p} />
                      <span className="flex min-w-0 flex-col gap-0.5">
                        <span className="line-clamp-2 font-medium">{p.name}</span>
                        <span className="truncate text-xs text-muted-foreground">
                          Арт. {p.sku} · {p.group}
                        </span>
                      </span>
                    </span>
                  </TableCell>
                  <TableCell className="tracking-wider tabular-nums">{p.plu}</TableCell>
                  <TableCell className="font-medium tabular-nums">{uah(p.price)}</TableCell>
                  <TableCell>
                    <StockBadge state={p.state ?? 'ok'} text={p.stock} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      ) : (
        <ul aria-label="Товари" className="flex flex-col gap-3">
          {WEIGHED.map((p) => (
            <li key={p.id} className="flex items-center gap-3 rounded-md py-2.5 pr-4 pl-4">
              <ProductThumb product={p} />
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="line-clamp-2 text-sm font-medium break-words">{p.name}</span>
                <span className="flex min-w-0 flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
                  <span className="tabular-nums">Код {p.plu}</span>·
                  <StockBadge state={p.state ?? 'ok'} text={p.stock} />
                </span>
              </span>
              <span className="flex shrink-0 flex-col items-end gap-0.5 text-sm">
                <span className="font-semibold tabular-nums">{uah(p.price)}</span>
                <span className="text-xs text-muted-foreground">за кг</span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

export function MockScalesPage() {
  const [params] = useSearchParams()
  const v = ['a', 'b', 'c'].includes(params.get('v')) ? params.get('v') : 'a'
  const second = params.get('s') === '2'
  let screen
  if (v === 'a') screen = second ? <SettingsA /> : <TillScreen />
  else if (v === 'b') screen = second ? <TillScreen /> : <SettingsB />
  else screen = second ? <TillScreen codeNote /> : <ProductsC />
  return <TooltipProvider>{screen}</TooltipProvider>
}

