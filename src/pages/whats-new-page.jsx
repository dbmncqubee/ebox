import { useEffect, useState } from 'react'

import { Block } from '@/components/list-box'
import { Page, PageHeader } from '@/components/page'
import { NewTag } from '@/components/new-tag'
import { Pill, PillRow } from '@/components/pill'
import { markWhatsNewSeen, unseenCount, WHATS_NEW, WHERE, whatsNewByDay } from '@/lib/whats-new'

const FILTERS = [
  { value: 'any', label: 'Усе' },
  { value: 'win', label: WHERE.win.label },
  { value: 'web', label: WHERE.web.label },
  { value: 'phone', label: WHERE.phone.label },
]
// запис «Усюди» — у кожному фільтрі: він є і в програмі, і на сайті, і на телефоні
const fits = (item, filter) => filter === 'any' || item.where === 'all' || item.where === filter

const dayFormat = new Intl.DateTimeFormat('uk-UA', { day: 'numeric', month: 'long', year: 'numeric' })
const dayLabel = (iso) => {
  const [y, m, d] = iso.split('-').map(Number)
  return dayFormat.format(new Date(y, m - 1, d)).replace(/\s*р\.$/, '')
}

/** Мітка «де є»: Усюди / Програма для Windows / Сайт / Телефон. */
function WhereTag({ where }) {
  const w = WHERE[where] ?? WHERE.all
  return (
    <span className="inline-flex h-6 w-fit shrink-0 items-center gap-1.5 rounded-sm bg-gs-a200 px-2 text-xs font-medium text-gs-1000">
      <w.icon aria-hidden="true" size={14} />
      {w.label}
    </span>
  )
}

/** Запис: значок · назва → опис → мітка «де є». */
function Entry({ item }) {
  const Icon = item.icon
  return (
    <li className="flex gap-3">
      <span aria-hidden="true" className="flex h-5 w-6 shrink-0 items-center justify-center text-muted-foreground">
        <Icon size={20} />
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <h4 className="text-sm font-semibold">{item.title}</h4>
        <p className="text-sm text-muted-foreground">{item.text}</p>
        <WhereTag where={item.where} />
      </div>
    </li>
  )
}

/**
 * «Що нового» (власник 2026-12-12, варіант A): одна стрічка оновлень сайту, телефона й програми для Windows — день → записи,
 * у кожного мітка «де є»; функція, що вийшла всюди, описана один раз («Усюди»). Угорі «пігулки» — показати лише своє.
 * Відкривається з меню профілю (ПК) і з «Ще» (телефон); поки не відкрили — там мітка «Нове», а тут «Нове» в днях,
 * яких ще не бачили на цьому пристрої. Дані — lib/whats-new.js.
 */
export function WhatsNewPage() {
  const [filter, setFilter] = useState('any')
  // скільки записів були новими, коли сторінку відкрили (мітка «Нове» не зникає одразу з екрана)
  const [fresh] = useState(() => unseenCount())
  useEffect(() => {
    document.title = 'Що нового — EBox'
    markWhatsNewSeen()
  }, [])
  const freshIds = new Set(WHATS_NEW.slice(0, fresh).map((x) => x.id))
  const days = whatsNewByDay(WHATS_NEW.filter((x) => fits(x, filter)))

  return (
    <Page className="gap-3">
      <PageHeader title="Що нового" />
      <PillRow label="Де">
        {FILTERS.map((f) => (
          <Pill key={f.value} selected={filter === f.value} onClick={() => setFilter(f.value)}>
            {f.label}
          </Pill>
        ))}
      </PillRow>
      {days.map((day) => (
        <Block
          key={day.date}
          title={dayLabel(day.date)}
          actions={day.items.some((x) => freshIds.has(x.id)) ? <NewTag /> : null}
        >
          {/* записи — через 12px, як і від краю картки (рядки без ліній, варіант C) */}
          <ul className="flex flex-col gap-3">
            {day.items.map((item) => (
              <Entry key={item.id} item={item} />
            ))}
          </ul>
        </Block>
      ))}
    </Page>
  )
}
