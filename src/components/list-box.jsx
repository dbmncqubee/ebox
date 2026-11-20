import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { cn } from '@/lib/utils'

/*
 * Блоки й рядки (DESIGN.md, «Блоки й списки»). Один вигляд для кожного блока, списку й квадрата-значка:
 * класів surface / divide-y / rounded-2xl у сторінках напряму не пишемо.
 */

const TONES = {
  default: 'text-muted-foreground',
  primary: 'text-primary',
  warning: 'text-amber-600 dark:text-amber-400',
  danger: 'text-destructive',
  success: 'text-emerald-600 dark:text-emerald-400',
}

/**
 * Квадрат зі значком: 40px (заокруглення 10px) у рядку, lg — 48px (16px) у плитці; тло поля (bg-control).
 * tone — колір значка (default сірий, primary зелений, warning жовтий, danger червоний, success зелений стану).
 */
export function IconBox({ icon: Icon, tone = 'default', size = 'md', className, children }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        'flex shrink-0 items-center justify-center bg-control',
        size === 'lg' ? 'size-12 rounded-xl [&_svg]:size-6' : 'size-10 rounded-md [&_svg]:size-4.5',
        TONES[tone] ?? TONES.default,
        className
      )}
    >
      {Icon ? <Icon /> : children}
    </span>
  )
}

/**
 * Блок сторінки / вікна: тло surface, 16px заокруглення, поле 8px (як між кнопками — рішення власника 2026-11-19), усередині — 8px між частинами.
 * title — назва блоку (h3, 14px), actions — праворуч від назви (кнопки, примітка).
 */
export function Block({ title, actions, as: Tag = 'section', className, children, ...props }) {
  return (
    <Tag aria-label={Tag === 'section' && typeof title === 'string' ? title : undefined} className={cn('flex min-w-0 flex-col gap-5 overflow-hidden rounded-[24px] bg-card px-5 py-5 text-sm text-card-foreground shadow-sm ring-1 ring-foreground/5 dark:ring-foreground/10', className)} {...props}>
      {(title || actions) && (
        <div className="flex min-h-5 flex-wrap items-center justify-between gap-x-2 gap-y-2">
          {title && <h3 className="text-base font-medium">{title}</h3>}
          {actions}
        </div>
      )}
      {children}
    </Tag>
  )
}

/** Список рядків у блоці: лінії між рядками, тло наведення не виходить за заокруглення. */
export function ListBox({ as: Tag = 'div', className, children, ...props }) {
  return (
    <Tag className={cn('flex flex-col divide-y overflow-hidden rounded-[24px] bg-card text-card-foreground shadow-sm ring-1 ring-foreground/5 dark:ring-foreground/10', className)} {...props}>
      {children}
    </Tag>
  )
}

/**
 * Рядок списку: 8px з усіх боків і між частинами (рішення власника 2026-11-19); щонайменше 56px (значок 40px + поля).
 * icon / iconTone — квадрат ліворуч; title + description — назва (14px) і опис під нею (12px сірий);
 * end — праворуч (перемикач, сума, «⋯», ›). onClick / href через as — рядок натискається весь.
 * children — те, що під рядком (поле, що відкривається перемикачем) — з відступом 8px.
 */
export function ListRow({ icon, iconTone, title, description, end, as: Tag = 'div', className, children, ...props }) {
  const interactive = Tag === 'button' || Tag === 'a' || props.onClick
  return (
    <Tag
      {...(Tag === 'button' ? { type: 'button' } : {})}
      className={cn(
        'flex w-full flex-col gap-2 px-4 py-3 text-left',
        interactive && 'outline-none transition-colors hover:bg-accent/50 focus-visible:bg-accent/50 focus-visible:ring-[3px] focus-visible:ring-ring/50',
        className
      )}
      {...props}
    >
      <span className="flex w-full min-w-0 items-center gap-4">
        {icon && <IconBox icon={icon} tone={iconTone} />}
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="text-sm font-medium break-words">{title}</span>
          {description && <span className="text-xs text-muted-foreground">{description}</span>}
        </span>
        {end}
      </span>
      {children}
    </Tag>
  )
}

/**
 * Рядок «назва → перемикач» (налаштування): рядок 40px, натискається назва; description — сірий опис під назвою;
 * children — що відкривається під рядком, коли увімкнено (поле, сегменти) — через 8px.
 */
export function SwitchRow({ id, label, description, checked, onChange, disabled, icon, iconTone, children }) {
  return (
    <div className="flex flex-col gap-2 px-4 py-3">
      <div className="flex items-center gap-4">
        {icon && <IconBox icon={icon} tone={iconTone} />}
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <Label htmlFor={id} className="cursor-pointer leading-snug">
            {label}
          </Label>
          {description && <span className="text-xs text-muted-foreground">{description}</span>}
        </span>
        <Switch id={id} checked={checked} disabled={disabled} onCheckedChange={onChange} />
      </div>
      {children}
    </div>
  )
}
