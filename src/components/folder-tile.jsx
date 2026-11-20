import { Link } from 'react-router-dom'
import { Folder, Pencil, Plus } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { CountBadge } from '@/components/count-badge'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'

/**
 * Сітка папок: 1 колонка на телефоні, 2 з sm, 4 з xl; папка ↔ папка 16px (gap-4).
 * children — <AddTile /> и <FolderTile /> (каждая оборачивается в <li>).
 */
export function FolderGrid({ children }) {
  const items = [children].flat(Infinity).filter(Boolean)
  // одна сітка на всіх сторінках: 1 → 2 (sm) → 4 (xl) колонки — плитки сусідніх розділів однакової ширини,
  // 4 плитки — 2 × 2 або 4 в ряд (без «сироти» 3 + 1)
  const cols = 'sm:grid-cols-2 xl:grid-cols-4'
  return (
    <ul className={`grid gap-4 ${cols}`}>
      {items.map((child) => (
        <li key={child.key}>{child}</li>
      ))}
    </ul>
  )
}

/** Розділ сторінки з папками (без підказок): заголовок → папки 16px (gap-4). */
export function FolderSection({ title, children }) {
  return (
    <section className="flex flex-col gap-4">
      <h2 className="text-xl leading-tight font-semibold tracking-tight">{title}</h2>
      {[children].flat(Infinity).some(Boolean) && <FolderGrid>{children}</FolderGrid>}
    </section>
  )
}

/* Общий вид плиток: край → содержимое 16px (p-4), иконка → текст → кнопка 16px (gap-4),
   название → описание 6px (gap-1.5), иконка в квадрате 48×48px. */
const TILE =
  'surface group/tile relative flex h-full w-full items-center gap-3 rounded-[24px] px-5 py-4 text-left text-card-foreground transition-colors hover:bg-accent'
const TILE_ICON =
  'icon-tile flex size-6 shrink-0 items-center justify-center text-muted-foreground [&_svg]:size-6'

/**
 * Плитка-папка: сеть, магазин, склад. Вся плитка — ссылка (растянутая),
 * action — необязательная кнопка справа поверх неё (например, «Редагувати»).
 * count — сповіщення всередині (червоний лічильник праворуч від назви; 0 — немає).
 * icon — іконка в квадраті (за замовчуванням папка; магазин / склад без мережі — свої); tone "warning" — жовта.
 */
export function FolderTile({ to, title, description, warning, action, count = 0, icon: Icon = Folder, tone }) {
  const Body = to ? Link : 'div'
  return (
    <div
      className={`${TILE} has-[a:hover]:bg-accent has-[a:focus-visible]:ring-[3px] has-[a:focus-visible]:ring-ring/50`}
    >
      {/* tone="warning" — значок жовтим (тривога: «Закінчуються N товарів») */}
      {/* через cn: жовтий ЗАМІНЮЄ сірий TILE_ICON (склеєні рядком обидва кольори — у світлій темі вигравав сірий) */}
      <span className={cn(TILE_ICON, 'group-has-[a:hover]/tile:bg-background', tone === 'warning' && 'text-amber-600 dark:text-amber-400')}>
        <Icon className="size-6" aria-hidden="true" />
      </span>

      {/* без to — плитка без переходу (напр. точка в архіві) */}
      <Body
        {...(to ? { to } : {})}
        className={`flex min-w-0 flex-1 flex-col gap-1.5 outline-none${to ? ' after:absolute after:inset-0 after:rounded-[24px]' : ''}`}
      >
        <span className="flex min-w-0 items-center gap-2">
          <span className="truncate text-sm font-medium">{title}</span>
          <CountBadge count={count} />
        </span>
        {description && (
          <span className="truncate text-sm text-muted-foreground">{description}</span>
        )}
        {/* warning — важливий стан червоним (напр. «Немає каси») */}
        {warning && <span className="truncate text-sm text-destructive">{warning}</span>}
      </Body>

      {action && <div className="relative z-10 shrink-0">{action}</div>}
    </div>
  )
}

/**
 * Плитка «Додати…» — всегда первая в сетке. Слева плюс, вся плитка — кнопка,
 * открывающая окно создания.
 */
export function AddTile({ title, description, onClick }) {
  return (
    <button
      type="button"
      aria-haspopup="dialog"
      onClick={onClick}
      className={`${TILE} outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring`}
    >
      <span className={`${TILE_ICON} group-hover/tile:bg-background`}>
        <Plus className="size-6" aria-hidden="true" />
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-1.5">
        <span className="truncate text-sm font-medium">{title}</span>
        {description && (
          <span className="truncate text-sm text-muted-foreground">{description}</span>
        )}
      </span>
    </button>
  )
}

/** Кнопка-карандаш «Редагувати» на плитке: 40×40px, подсказка при наведении. */
export function EditTileButton({ label, onClick }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          variant="secondary"
          size="icon"
          className="text-muted-foreground hover:text-foreground"
          aria-label={label}
          aria-haspopup="dialog"
          onClick={onClick}
        >
          <Pencil aria-hidden="true" />
        </Button>
      </TooltipTrigger>
      <TooltipContent>Редагувати</TooltipContent>
    </Tooltip>
  )
}
