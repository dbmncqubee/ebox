import { createContext, useContext, useState } from 'react'
import { createPortal } from 'react-dom'
import { ChevronLeft } from 'lucide-react'
import { Link } from 'react-router-dom'

import { EditTitleButton, TitleForm } from '@/components/networks/network-actions'
import { Button } from '@/components/ui/button'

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
 * Верх сторінки керування: «‹ рівень вище» (parent { to, label }, якщо є) → назва 24/600 і «✎» → одне речення (text).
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
        <Button asChild variant="secondary" size="sm" className="mb-1 self-start">
          <Link to={parent.to}>
            <ChevronLeft aria-hidden="true" />
            {parent.label}
          </Link>
        </Button>
      )}
      {editing && edit ? (
        <TitleForm edit={edit} onDone={() => setEditing(false)} />
      ) : (
        <>
          <div className="flex min-h-10 min-w-0 items-center gap-2">
            <h1 className="min-w-0 truncate text-2xl leading-tight font-semibold tracking-tight">{title}</h1>
            {edit && <EditTitleButton label={edit.label} onClick={() => setEditing(true)} />}
            {(actions || slotRef) && (
              <div ref={slotRef} className="ml-auto flex shrink-0 items-center gap-3 empty:hidden">
                {actions}
              </div>
            )}
          </div>
          {text && <p className="text-sm text-muted-foreground">{text}</p>}
        </>
      )}
    </header>
  )
}
