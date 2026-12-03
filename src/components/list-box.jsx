import { Switch } from '@/components/ui/switch'
import { cn } from '@/lib/utils'

/*
 * Блоки й рядки (DESIGN.md, «Блоки й списки»). Один вигляд для кожного блока, списку й квадрата-значка:
 * класів surface / divide-y / rounded-2xl у сторінках напряму не пишемо.
 */

const TONES = {
  default: 'text-muted-foreground',
  primary: 'text-gs-green-fg',
  warning: 'text-gs-amber-fg',
  danger: 'text-destructive',
  success: 'text-gs-green-fg',
}

/**
 * Значок БЕЗ тла (рішення власника 2026-11-20, як у shadcn): 18px у рядку, lg — 24px у плитці.
 * tone — колір значка (default сірий, primary зелений, warning жовтий, danger червоний, success зелений стану).
 */
export function IconBox({ icon: Icon, tone = 'default', size = 'md', className, children }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        'icon-tile flex shrink-0 items-center justify-center',
        size === 'lg' ? 'size-6 [&_svg]:size-6' : 'size-5 [&_svg]:size-4.5',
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
    <Tag data-block="" aria-label={Tag === 'section' && typeof title === 'string' ? title : undefined} className={cn('flex min-w-0 flex-col gap-3 overflow-hidden rounded-xl bg-gs-bg p-4 text-sm text-gs-1000 shadow-gs-border', className)} {...props}>
      {(title || actions) && (
        <div className="flex min-h-5 flex-wrap items-center justify-between gap-x-2 gap-y-2">
          {title && <h3 className="text-base font-semibold">{title}</h3>}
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
    <Tag data-list-box="" className={cn('flex flex-col divide-y divide-gs-a400 overflow-hidden rounded-xl bg-gs-bg text-gs-1000 shadow-gs-border', className)} {...props}>
      {children}
    </Tag>
  )
}

/**
 * Рядок списку: з боків 20px — як усередині Block (рішення власника 2026-11-20), згори й знизу 12px.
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
        'flex w-full flex-col gap-3 px-4 py-3 text-left',
        interactive && 'outline-none transition-colors hover:bg-gs-a100 focus-visible:bg-gs-a100',
        className
      )}
      {...props}
    >
      <span className="flex w-full min-w-0 items-center gap-3">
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
 * РЯДОК НАЛАШТУВАННЯ (рішення власника 2026-12-03, будова «А · Рядки», DESIGN.md «Рядки налаштувань») — ОДИН для всіх сторінок
 * налаштувань: ліворуч назва (font-medium) і пояснення під нею сірим (hint), праворуч — значення в колонці ОДНІЄЇ ширини (320px),
 * тож усі поля сторінки стоять по одній лінії. Рядок — щонайменше 64px, поля 16 / 12. Вузько (телефон, менше 576px блока) — значення під назвою на всю ширину;
 * inline — коротке значення (перемикач, час, число, кнопка) лишається праворуч і на телефоні. Рядки — у рамці ListBox (лінії між ними).
 *   htmlFor — id поля (назва — його підпис); tone="warning" — пояснення жовтим (чеки не фіскальні тощо);
 *   children — що під рядком на всю ширину (помилка, вкладений список).
 */
export function SettingRow({ label, hint, htmlFor, control, inline = false, tone, className, children }) {
  const Name = htmlFor ? 'label' : 'span'
  return (
    <div className={cn('flex min-h-16 flex-col justify-center gap-3 px-4 py-3', className)}>
      <div className={cn('flex min-h-9 gap-x-6 gap-y-2.5', inline ? 'items-center' : 'flex-col @xl:flex-row @xl:items-center')}>
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <Name htmlFor={htmlFor} className={cn('text-sm font-medium break-words', htmlFor && 'cursor-pointer')}>
            {label}
          </Name>
          {hint && <span className={cn('text-xs', tone === 'warning' ? 'text-gs-amber-fg' : 'text-muted-foreground')}>{hint}</span>}
        </div>
        {control && (
          <div
            className={cn(
              'flex min-w-0 shrink-0 justify-end',
              // сегменти — 13px: три назви вміщаються в 320px і на телефоні; вузько поля 40px — легше влучити пальцем
              '[&_[role=radio]]:px-2 [&_[role=radio]]:text-[0.8125rem] @max-xl:[&_[data-slot=segmented]]:h-10 @max-xl:[&_[data-slot=select-trigger]]:h-10',
              !inline && '@xl:w-80'
            )}
          >
            {control}
          </div>
        )}
      </div>
      {children}
    </div>
  )
}

/**
 * Рядок-примітка в рамці (порожньо, «Ще ніхто не почав роботу», текст-пояснення) — 56px, ліворуч значок 16 і текст сірим.
 * action — дія порожнього розділу («Прив’язати цей комп’ютер»): у тому ж рядку праворуч, кнопка 32px; вузько — під текстом, 36px
 * (варіант «А · Рядки — точно», 2026-12-03).
 */
export function NoteRow({ icon: Icon, tone, action, className, children }) {
  return (
    <div className={cn('flex min-h-14 flex-wrap items-center gap-x-3 gap-y-3 px-4 py-3 text-sm', tone === 'warning' ? 'text-gs-amber-fg' : 'text-muted-foreground', className)}>
      {Icon && <Icon aria-hidden="true" className="size-4 shrink-0" />}
      <div className="min-w-0 flex-1">{children}</div>
      {action && <div className="flex shrink-0 items-center gap-2 text-gs-1000 @max-xl:basis-full @xl:[&_[data-size]]:h-8 @xl:[&_[data-size]]:text-[0.8125rem]">{action}</div>}
    </div>
  )
}

/**
 * Рядок «назва → перемикач» (налаштування): натискається весь рядок; наведення на рядок підсвічує кільцем сам перемикач — видно,
 * який перемикач чий навіть на широкому екрані (рішення власника 2026-11-30: тло рядка виходило за лінії-розділювачі);
 * поля рядка — як у всіх рядків (згори й знизу 12px до ліній, по боках урівень з назвою розділу); description — сірий опис під назвою;
 * children — що відкривається під рядком, коли увімкнено (поле, сегменти) — через 8px.
 */
export function SwitchRow({ id, label, description, checked, onChange, disabled, icon, iconTone, children }) {
  return (
    <div className="flex flex-col gap-3 px-4 py-3">
      <label htmlFor={id} className={cn('group/row flex items-center gap-3', disabled ? 'cursor-default' : 'cursor-pointer')}>
        {icon && <IconBox icon={icon} tone={iconTone} />}
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="text-sm leading-snug font-medium">{label}</span>
          {description && <span className="text-xs text-muted-foreground">{description}</span>}
        </span>
        <Switch id={id} checked={checked} disabled={disabled} onCheckedChange={onChange} className={cn('transition-shadow', !disabled && 'group-hover/row:ring-4 group-hover/row:ring-gs-a400')} />
      </label>
      {children}
    </div>
  )
}
