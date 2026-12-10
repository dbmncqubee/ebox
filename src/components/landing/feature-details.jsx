import { ArrowUpRight, Check, Mail, MessageCircle, Phone, QrCode, Send } from 'lucide-react'

import { StockBadge } from '@/components/stock-badge'
import { cn } from '@/lib/utils'

/*
 * Подробиці можливостей для головної сторінки гостя (рішення власника 2026-12-02: «при натисканні на картку — розгортається
 * на екран і показує більше, з прикладами»). Кожна: вступ, що вміє (список), приклад — як це виглядає в EBox.
 * Усі дані в прикладах — вигадані.
 */

const money = (n) => n.toLocaleString('uk-UA', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

function Row({ left, right, className }) {
  return (
    <div className={cn('flex items-baseline justify-between gap-3', className)}>
      <span className="min-w-0">{left}</span>
      <span className="shrink-0 tabular-nums">{right}</span>
    </div>
  )
}

/* ── приклади ───────────────────────────────────────────────────────────────── */

function ReceiptExample() {
  const items = [
    ['Кава зернова 1 кг', 1, 420],
    ['Чашка керамічна', 2, 90],
  ]
  return (
    <div className="mx-auto w-full max-w-xs rounded-lg bg-white p-4 font-mono text-xs leading-5 text-neutral-900 shadow-gs-modal">
      <p className="text-center font-semibold">ФОП Приклад О. О.</p>
      <p className="text-center">Магазин на Садовій</p>
      <p className="text-center text-neutral-500">ФН ПРРО 4000123456</p>
      <div className="my-2 border-t border-dashed border-neutral-300" />
      {items.map(([name, qty, price]) => (
        <div key={name}>
          <p>{name}</p>
          <Row left={`${qty} × ${money(price)}`} right={money(qty * price)} />
        </div>
      ))}
      <Row left="Знижка покупцю 5 %" right="−30,00" />
      <div className="my-2 border-t border-dashed border-neutral-300" />
      <Row left={<b>СУМА</b>} right={<b>570,00 ₴</b>} className="text-sm" />
      <Row left="Картка" right="570,00" />
      <div className="my-2 border-t border-dashed border-neutral-300" />
      <div className="flex items-center justify-between gap-3">
        <div>
          <p>Чек № 1024</p>
          <p className="text-neutral-500">02.12.2026 10:42</p>
          <p className="font-semibold">ОНЛАЙН</p>
        </div>
        <QrCode className="size-12 text-neutral-800" strokeWidth={1.25} />
      </div>
    </div>
  )
}

function StockExample() {
  const rows = [
    ['Кава зернова 1 кг', ['ok', '24 шт'], ['low', '2 шт'], ['ok', '120 шт']],
    ['Чашка керамічна', ['ok', '15 шт'], ['ok', '9 шт'], ['ok', '60 шт']],
    ['Шоколад чорний', ['out'], ['ok', '31 шт'], ['low', '5 шт']],
  ]
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-center text-xs">
        <thead className="text-muted-foreground">
          <tr>
            <th className="py-2 font-medium">Товар</th>
            <th className="py-2 font-medium">Садова</th>
            <th className="py-2 font-medium">Центр</th>
            <th className="py-2 font-medium">Склад</th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {rows.map(([name, ...cells]) => (
            <tr key={name}>
              <td className="py-2.5 text-sm">{name}</td>
              {cells.map(([state, text], i) => (
                <td key={i} className="py-2.5">
                  <StockBadge state={state} text={text} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function DocExample() {
  const rows = [
    ['Кава зернова 1 кг', 20, 310],
    ['Чашка керамічна', 40, 45],
    ['Шоколад чорний', 60, 32],
  ]
  const total = rows.reduce((s, [, q, p]) => s + q * p, 0)
  const paid = 8000
  return (
    <div className="flex flex-col gap-3 text-sm">
      <div className="flex items-center justify-between gap-3">
        <div>
          <p className="font-semibold">Прихід № 18</p>
          <p className="text-xs text-muted-foreground">ТОВ «Кава Імпорт» → Склад</p>
        </div>
        <span className="rounded-full bg-gs-green/15 px-2.5 py-0.5 text-xs font-medium text-gs-green-fg">Проведено</span>
      </div>
      <div className="flex flex-col divide-y">
        {rows.map(([name, qty, price]) => (
          <Row
            key={name}
            className="py-2"
            left={name}
            right={
              <span className="text-muted-foreground">
                {qty} × {money(price)} = <span className="text-foreground">{money(qty * price)}</span>
              </span>
            }
          />
        ))}
      </div>
      <div className="flex flex-col gap-1 border-t pt-2">
        <Row left="Сума" right={<b>{money(total)} ₴</b>} />
        <Row left="Оплачено" right={`${money(paid)} ₴`} />
        <Row left={<span className="text-gs-amber-fg">Борг постачальнику</span>} right={<span className="text-gs-amber-fg">{money(total - paid)} ₴</span>} />
      </div>
    </div>
  )
}

function CustomerExample() {
  return (
    <div className="flex flex-col gap-4 text-sm">
      <div className="flex items-center gap-3">
        <span className="flex size-11 items-center justify-center rounded-full bg-gs-accent/15 font-semibold text-gs-accent-ink">ОК</span>
        <div>
          <p className="font-semibold">Олена Коваль</p>
          <p className="text-xs text-muted-foreground tabular-nums">067 *** ** 12 · olena@example.com</p>
        </div>
      </div>
      <div className="grid grid-cols-3 gap-2 text-center">
        {[
          ['Знижка', '5 %'],
          ['Бонуси', '120'],
          ['Покупок', '18'],
        ].map(([label, value]) => (
          <div key={label} className="rounded-lg bg-gs-a100 py-2">
            <p className="text-xs text-muted-foreground">{label}</p>
            <p className="font-semibold tabular-nums">{value}</p>
          </div>
        ))}
      </div>
      <div>
        <p className="mb-2 text-xs text-muted-foreground">Надіслати е-чек</p>
        <div className="flex flex-wrap gap-2">
          {[
            [MessageCircle, 'Viber'],
            [Send, 'Telegram'],
            [Phone, 'SMS'],
            [Mail, 'Пошта'],
          ].map(([Icon, label]) => (
            <span key={label} className="flex items-center gap-1.5 rounded-md bg-gs-a100 px-3 py-1.5 text-xs font-medium">
              <Icon className="size-3.5" />
              {label}
            </span>
          ))}
        </div>
      </div>
    </div>
  )
}

function PromoExample() {
  const promos = [
    ['Вихідні', 'Усі товари · 6–7 грудня', '−10 %', 'ok', 'Діє'],
    ['Кава тижня', 'Група «Кава» · 1–14 грудня', '−15 %', 'ok', 'Діє'],
    ['Новий рік', 'Товари · 25–31 грудня', '−50 ₴ за од.', 'soon', 'Скоро'],
  ]
  return (
    <div className="flex flex-col gap-4 text-sm">
      <div className="flex flex-col divide-y">
        {promos.map(([name, target, value, state, label]) => (
          <div key={name} className="flex items-center justify-between gap-3 py-2.5">
            <div className="min-w-0">
              <p className="font-medium">{name}</p>
              <p className="truncate text-xs text-muted-foreground">{target}</p>
            </div>
            <div className="flex shrink-0 flex-col items-end gap-0.5">
              <span className="font-semibold tabular-nums text-gs-accent-ink">{value}</span>
              <span className={cn('text-xs', state === 'ok' ? 'text-gs-green-fg' : 'text-gs-amber-fg')}>{label}</span>
            </div>
          </div>
        ))}
      </div>
      <div className="rounded-lg bg-gs-a100 p-3">
        <Row left="Кава зернова 1 кг" right={<span className="text-muted-foreground line-through">420,00</span>} />
        <Row left={<span className="text-xs text-muted-foreground">Акція «Кава тижня» −15 %</span>} right={<b>357,00 ₴</b>} />
        <Row className="mt-1 text-xs text-muted-foreground" left="Бонусів покупцю" right="+10,71" />
      </div>
    </div>
  )
}

function PeopleExample() {
  const people = [
    ['Ірина', 'Каса, Покупці', '09:00–18:00', 'ok', 'На зміні'],
    ['Андрій', 'Облік, Прихід', '08:00–17:00', 'ok', 'На зміні'],
    ['Марія', 'Каса', '12:00–21:00', 'off', 'Поза графіком'],
  ]
  const log = [
    ['10:42', 'Ірина', 'продала чек № 1024'],
    ['11:05', 'Андрій', 'провів прихід № 18'],
  ]
  return (
    <div className="flex flex-col gap-4 text-sm">
      <div className="flex flex-col divide-y">
        {people.map(([name, rights, hours, state, label]) => (
          <div key={name} className="flex items-center justify-between gap-3 py-2">
            <div className="min-w-0">
              <p className="font-medium">{name}</p>
              <p className="truncate text-xs text-muted-foreground">
                {rights} · {hours}
              </p>
            </div>
            <span className={cn('flex shrink-0 items-center gap-1.5 text-xs', state === 'ok' ? 'text-gs-green-fg' : 'text-muted-foreground')}>
              <span className={cn('size-1.5 rounded-full', state === 'ok' ? 'bg-gs-green' : 'bg-current')} />
              {label}
            </span>
          </div>
        ))}
      </div>
      <div>
        <p className="mb-2 text-xs text-muted-foreground">Журнал дій</p>
        {log.map(([time, who, what]) => (
          <p key={time} className="text-xs">
            <span className="text-muted-foreground tabular-nums">{time}</span> <b className="font-medium">{who}</b> {what}
          </p>
        ))}
      </div>
    </div>
  )
}

/* ── подробиці кожної можливості (той самий порядок, що й картки) ────────────── */

export const FEATURE_DETAILS = {
  'Каса з ПРРО': {
    lead: 'Програмний РРО: чек реєструється в ДПС з вашим ключем КЕП. Касовий апарат не потрібен.',
    points: [
      'Продаж за штрихкодом, пошуком чи плитками товарів',
      'Готівка чи картка — решта рахується сама',
      'Знижки покупцю й акції спрацьовують на касі самі',
      'Повернення за чеком',
      'Відкриття й закриття зміни, Z-звіт',
      'Сервер ДПС не відповідає — каса продає в офлайн-режимі ДПС, а чеки доправить сама, щойно він запрацює',
      'Касу можна відкрити й з телефона',
    ],
    example: <ReceiptExample />,
  },
  'Залишки по всіх точках': {
    lead: 'Товар один на всю мережу, а залишок — свій у кожному магазині й на складі.',
    points: [
      'Залишок у кожній точці — в одній таблиці',
      'Мінімальний залишок: товару мало — мітка жовта, закінчився — червона',
      'Варіанти товару: розмір, колір, об’єм',
      'Групи товарів і пошук будь-якою розкладкою',
      'Імпорт і експорт в Excel',
    ],
    example: <StockExample />,
  },
  'Прихід і облік': {
    lead: 'Кожен рух товару — документом: видно, що, звідки, скільки й за якою ціною.',
    points: [
      'Прихід від постачальника із закупівельною ціною',
      'Списання, переміщення між точками, інвентаризація',
      'Чернетка — проведете, коли все перевірите',
      'Борги постачальникам і оплати',
      'Уся історія документів',
    ],
    example: <DocExample />,
  },
  'Покупці й е-чеки': {
    lead: 'Знайте своїх покупців: знижка й бонуси — на касі за номером телефону.',
    points: [
      'Пошук покупця за номером телефону прямо на касі',
      'Персональна знижка й бонуси',
      'Е-чек у Viber, Telegram, SMS чи на пошту — замість паперу',
      'Пошта й телефон зберігаються в картці покупця',
      'Імпорт і експорт в Excel',
    ],
    example: <CustomerExample />,
  },
  'Акції й знижки': {
    lead: 'Налаштуйте раз — каса сама порахує знижку, акцію й бонуси покупцю.',
    points: [
      'Акції на дати: відсоток чи сума за одиницю',
      'На всі товари, на групи чи на окремі товари',
      'Знижка на групу товарів назавжди',
      'Бонусна програма: нараховуються з чека, списуються при оплаті',
      'Скільки знижки може дати продавець — вирішуєте ви',
    ],
    example: <PromoExample />,
  },
  Працівники: {
    lead: 'Кожен працює під своїм акаунтом і бачить лише те, що ви дозволили.',
    points: [
      'Запрошення посиланням чи QR-кодом',
      'Права на кожну функцію, а не загальні «ролі»',
      'Робочий час: поза графіком — лише перегляд',
      'Доступ лише до своїх магазинів',
      'Журнал: хто, що й коли зробив',
    ],
    example: <PeopleExample />,
  },
}

/** Вміст вікна можливості: що вміє (ліворуч) і приклад (праворуч; на телефоні — нижче). */
export function FeatureDetailsBody({ title }) {
  const d = FEATURE_DETAILS[title]
  if (!d) return null
  return (
    <div className="grid grid-cols-1 gap-6 md:grid-cols-2 md:gap-8">
      <div className="flex flex-col gap-4">
        <p className="text-base text-muted-foreground">{d.lead}</p>
        <ul className="flex flex-col gap-2.5">
          {d.points.map((p) => (
            <li key={p} className="flex gap-2.5 text-sm">
              <span className="mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full bg-gs-green/15 text-gs-green-fg">
                <Check className="size-3" strokeWidth={2.5} />
              </span>
              {p}
            </li>
          ))}
        </ul>
      </div>
      <div className="flex flex-col gap-2">
        <p className="flex items-center gap-1 text-xs font-medium text-muted-foreground">
          <ArrowUpRight className="size-3.5" />
          Приклад
        </p>
        <div className="rounded-xl bg-gs-a100 p-4">{d.example}</div>
      </div>
    </div>
  )
}
