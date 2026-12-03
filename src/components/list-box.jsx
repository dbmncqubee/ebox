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
 * налаштувань: ліворуч назва (font-medium) і пояснення під нею сірим (hint), праворуч — значення в колонці ОДНІЄЇ ширини (360px),
 * тож усі поля сторінки стоять по одній лінії. Вузько (телефон, менше 576px блока) — значення під назвою на всю ширину;
 * inline — коротке значення (перемикач, час, число, кнопка) лишається праворуч і на телефоні. Рядки — у рамці ListBox (лінії між ними).
 *   htmlFor — id поля (назва — його підпис); tone="warning" — пояснення жовтим (чеки не фіскальні тощо);
 *   media — що стоїть перед назвою, коли рядок — про когось чи щось (фото профілю, значок програми, літери організації, значок
 *   пристрою); звичайному налаштуванню значок не потрібен; as — тег рядка (li у списку ul);
 *   children — що під рядком на всю ширину (помилка, вкладений список).
 */
export function SettingRow({ label, hint, htmlFor, control, inline = false, tone, media, as: Tag = 'div', className, children }) {
  const Name = htmlFor ? 'label' : 'span'
  const text = (
    <div className="flex min-w-0 flex-1 flex-col gap-0.5">
      <Name htmlFor={htmlFor} className={cn('text-sm font-medium break-words', htmlFor && 'cursor-pointer')}>
        {label}
      </Name>
      {hint && <span className={cn('max-w-[42rem] text-xs', tone === 'warning' ? 'text-gs-amber-fg' : 'text-muted-foreground')}>{hint}</span>}
    </div>
  )
  return (
    <Tag className={cn('flex flex-col gap-3 px-4 py-3', className)}>
      <div className={cn('flex min-h-10 gap-x-6 gap-y-3', inline ? 'items-center' : 'flex-col @xl:flex-row @xl:items-center')}>
        {media ? (
          <div className="flex min-w-0 flex-1 items-center gap-3">
            {media}
            {text}
          </div>
        ) : (
          text
        )}
        {/* перемикач-сегменти займає всю колонку значень (360px), як поле й список над ним — правий стовпчик сторінки рівний з обох боків */}
        {control && <div className={cn('flex min-w-0 shrink-0 justify-end [&>:has(>[data-slot=segmented])]:w-full', !inline && '@xl:w-90')}>{control}</div>}
      </div>
      {children}
    </Tag>
  )
}

/**
 * Поле форми як рядок налаштування (DESIGN.md «Одна будова налаштувань»): назва й пояснення ліворуч, поле праворуч у тій самій колонці
 * 360px, помилка — під полем. optional — пояснення «Необов’язково». children — функція з атрибутами поля, як у FormField:
 *   <FieldRow id="x" label="Прізвище" error={…}>{(fieldProps) => <Input {...fieldProps} />}</FieldRow>
 */
export function FieldRow({ id, label, hint, optional, error, children }) {
  const errorId = `${id}-error`
  return (
    <SettingRow
      label={label}
      hint={hint ?? (optional ? 'Необов’язково' : undefined)}
      htmlFor={id}
      control={
        <div className="flex w-full min-w-0 flex-col gap-2" data-invalid={error ? true : undefined}>
          {children({ id, 'aria-invalid': error ? true : undefined, 'aria-describedby': error ? errorId : undefined })}
          {error && (
            <p id={errorId} className="text-sm text-destructive">
              {error}
            </p>
          )}
        </div>
      }
    />
  )
}

/**
 * Кнопки рядка (control у SettingRow): на ПК — своєї ширини, притиснуті праворуч; вузько (телефон) — під назвою, порівну на всю ширину.
 */
export function RowActions({ className, children }) {
  return <div className={cn('flex min-w-0 items-center gap-3 @max-xl:w-full @max-xl:[&>*]:flex-1', className)}>{children}</div>
}

/**
 * Рядок дії картки-форми — ОСТАННІМ рядком: кнопка («Зберегти», «Змінити пароль», «Додати організацію») праворуч, ліворуч — стан
 * («Пароль змінено.»); на телефоні кнопка на всю ширину. Кнопка стоїть там, де поля, які вона зберігає, а не внизу вікна.
 */
export function ActionRow({ status, children }) {
  return (
    <div className="flex flex-wrap items-center justify-end gap-3 px-4 py-3">
      <p role="status" className="min-w-0 flex-1 text-sm text-muted-foreground empty:hidden">
        {status}
      </p>
      <div className="flex gap-3 max-sm:w-full max-sm:[&>*]:flex-1">{children}</div>
    </div>
  )
}

/** Рядок-примітка в рамці (порожньо, «Ще ніхто не почав роботу», текст-пояснення) — ліворуч, сірим, як назва рядка. */
export function NoteRow({ icon: Icon, tone, className, children }) {
  return (
    <div className={cn('flex min-h-16 items-center gap-3 px-4 py-3 text-sm', tone === 'warning' ? 'text-gs-amber-fg' : 'text-muted-foreground', className)}>
      {Icon && <Icon aria-hidden="true" className="size-4 shrink-0" />}
      <div className="min-w-0 flex-1">{children}</div>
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
        {/* назва й пояснення — точно як у SettingRow (2px між ними): рядки однієї картки не «стрибають» */}
        <span className="flex min-h-10 min-w-0 flex-1 flex-col justify-center gap-0.5">
          <span className="text-sm font-medium break-words">{label}</span>
          {description && <span className="max-w-[42rem] text-xs text-muted-foreground">{description}</span>}
        </span>
        <Switch id={id} checked={checked} disabled={disabled} onCheckedChange={onChange} className={cn('transition-shadow', !disabled && 'group-hover/row:ring-4 group-hover/row:ring-gs-a400')} />
      </label>
      {children}
    </div>
  )
}
