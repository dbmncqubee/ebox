import { useState } from 'react'
import { ChevronLeft } from 'lucide-react'
import { Link } from 'react-router-dom'

import { EditTitleButton, TitleForm } from '@/components/networks/network-actions'
import { Button } from '@/components/ui/button'

/**
 * Верх сторінки керування: «‹ рівень вище» (parent { to, label }, якщо є) → назва 24/600 і «✎» → одне речення (text).
 * edit ({ label, fields, onSave } з network-actions) — «✎» біля назви: назва (й адреса) стають полями прямо тут, «Зберегти» / «Скасувати»
 * (рішення власника 2026-11-26, варіант «В»). Пункти — у лівій панелі, окремих «Налаштувань» немає.
 */
export function SettingsHeader({ title, text = '', parent = null, edit = null }) {
  const [editing, setEditing] = useState(false)
  return (
    <header className="flex flex-col gap-1">
      {parent && (
        <Button asChild variant="quiet" className="mb-1 self-start pl-0 has-[>svg:first-child]:pl-0">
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
          <div className="flex min-h-9 min-w-0 items-center gap-2">
            <h1 className="min-w-0 truncate text-2xl leading-tight font-semibold tracking-tight">{title}</h1>
            {edit && <EditTitleButton label={edit.label} onClick={() => setEditing(true)} />}
          </div>
          {text && <p className="text-sm text-muted-foreground">{text}</p>}
        </>
      )}
    </header>
  )
}
