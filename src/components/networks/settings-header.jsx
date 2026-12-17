import { createContext, useContext, useState } from 'react'
import { createPortal } from 'react-dom'
import { Breadcrumbs } from '@/components/breadcrumbs'
import { EditTitleButton, TitleForm } from '@/components/networks/network-actions'
import { cn } from '@/lib/utils'

/*
 * Місце для кнопок у шапці (рішення власника 2026-11-29: головна дія — угорі праворуч): блок сторінки ставить свою кнопку туди
 * <HeaderAction>…</HeaderAction> — кнопка лишається в блоці (її вікна й стан — там же), а видно її в шапці (портал).
 * Поза сторінкою з шапкою (немає місця) — кнопка стоїть, де написана.
 */
const HeaderSlot = createContext(undefined)
export const HeaderSlotProvider = HeaderSlot.Provider

export function HeaderAction({ children }) {
  const slot = useContext(HeaderSlot)
  if (slot === undefined) return children
  return slot ? createPortal(children, slot) : null
}

// 14px і там, де сторінка збільшує --text-sm для рядків (settings-blocks, PAGE)
const HINT = 'text-[0.875rem] leading-5 text-muted-foreground'

/**
 * Верх сторінки керування: шлях (crumbs — [{ label, to }], components/breadcrumbs; власник 2026-12-09) → назва 24/600 і «✎» → одне речення (text).
 * Довга назва переноситься, а не обрізається «…» (на телефоні поруч ✎ і ⋯).
 * edit ({ label, fields, onSave } з network-actions) — «✎» біля назви: назва (й адреса) стають полями прямо тут, «Зберегти» / «Скасувати»
 * (рішення власника 2026-11-26, варіант «В»). Пункти — у лівій панелі, окремих «Налаштувань» немає.
 * actions — головна дія сторінки (помаранчева «Додати …»): у самому верху, праворуч від назви, як «Додати товар» у «Товарах»
 * (рішення власника 2026-11-29). slotRef — місце для HeaderAction блоків сторінки.
 * Телефон — скрізь один порядок: назва → опис → кнопка своїм рядком праворуч (власник 2026-12-17). menu — кнопка-значок («⋯»):
 * вона лишається поруч із назвою. Опис — 14px на всіх сторінках.
 * pin — шапка прикріплена вгорі: шлях, назва й кнопки не прокручуються (власник 2026-12-12: «все пути … закрепи чтобы нельзя
 * было листать»); тло сторінки на відступ 12px над і під шапкою ховає рядки, що проходять під нею. Сторінки в StoreLayout
 * (прокручується колонка, шапку прикріплює скло вгорі — glass-top) — pin={false}.
 */
export function SettingsHeader({ title, text = '', crumbs = null, edit = null, actions = null, slotRef = null, pin = true, menu = false }) {
  const [editing, setEditing] = useState(false)
  return (
    <header className={cn('flex flex-col gap-1', pin && 'sticky top-[env(safe-area-inset-top,0px)] z-20 -mx-3 -mt-3 -mb-3 bg-background p-3')}>
      {crumbs && <Breadcrumbs items={crumbs} className="mb-2" />}
      {editing && edit ? (
        <TitleForm edit={edit} onDone={() => setEditing(false)} />
      ) : (
        <>
          {/* flex-wrap: на телефоні кнопки, що не влазять поруч із назвою, переходять у наступний рядок — назва не стискається
              в стовпчик по літері («Працівники», власник 2026-12-10) */}
          <div className="flex min-h-10 min-w-0 flex-wrap items-center gap-x-2 gap-y-3">
            <h1 className="max-w-full min-w-0 text-2xl leading-tight font-semibold tracking-tight [overflow-wrap:anywhere]">{title}</h1>
            {edit && <EditTitleButton label={edit.label} onClick={() => setEditing(true)} />}
            {text && !menu && <p className={cn(HINT, 'basis-full max-sm:-mt-2 sm:hidden')}>{text}</p>}
            {(actions || slotRef) && (
              <div ref={slotRef} className={cn('ml-auto flex max-w-full flex-wrap items-center justify-end gap-3 empty:hidden', !menu && 'max-sm:basis-full')}>
                {actions}
              </div>
            )}
          </div>
          {text && <p className={cn(HINT, !menu && 'max-sm:hidden')}>{text}</p>}
        </>
      )}
    </header>
  )
}
