import { createContext, useContext, useState } from 'react'
import { createPortal } from 'react-dom'
import { ChevronLeft } from 'lucide-react'
import { Link } from 'react-router-dom'

import { EditTitleButton, TitleForm } from '@/components/networks/network-actions'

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

/**
 * Верх сторінки керування (варіант «А · Рядки — точно», 2026-12-03): «‹ рівень вище» (parent { to, label }) — посилання 13/20 сіре
 * → 8px → назва 24/32 і «✎» 32 → 4px → одне речення (text) 14/20 сіре.
 * edit ({ label, fields, onSave } з network-actions) — «✎» біля назви: назва (й адреса) стають полями прямо тут, «Зберегти» / «Скасувати»
 * (рішення власника 2026-11-26, варіант «В»). Пункти — у лівій панелі, окремих «Налаштувань» немає.
 * actions — головна дія сторінки (помаранчева «Додати …»): у самому верху, праворуч від назви, як «Додати товар» у «Товарах»
 * (рішення власника 2026-11-29). slotRef — місце для HeaderAction блоків сторінки.
 */
export function SettingsHeader({ title, text = '', parent = null, edit = null, actions = null, slotRef = null }) {
  const [editing, setEditing] = useState(false)
  return (
    <header className="flex flex-col gap-1">
      {parent && (
        <Link
          to={parent.to}
          className="mb-1 flex h-5 items-center gap-1 self-start rounded-sm text-[0.8125rem] text-muted-foreground outline-none hover:text-gs-1000 focus-visible:ring-2 focus-visible:ring-ring/50"
        >
          <ChevronLeft aria-hidden="true" className="size-3.5" />
          {parent.label}
        </Link>
      )}
      {editing && edit ? (
        <TitleForm edit={edit} onDone={() => setEditing(false)} />
      ) : (
        <>
          <div className="flex min-h-9 min-w-0 items-center gap-1">
            <h1 className="min-w-0 truncate text-[1.375rem] leading-7 font-bold tracking-tight md:text-2xl md:leading-8">{title}</h1>
            {edit && <EditTitleButton label={edit.label} onClick={() => setEditing(true)} />}
            {(actions || slotRef) && (
              <div ref={slotRef} className="ml-auto flex shrink-0 items-center gap-3 empty:hidden">
                {actions}
              </div>
            )}
          </div>
          {text && <p className="text-[0.8125rem] leading-5 text-muted-foreground md:text-xs">{text}</p>}
        </>
      )}
    </header>
  )
}
