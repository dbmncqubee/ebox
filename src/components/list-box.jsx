import { Children, cloneElement, createContext, isValidElement } from 'react'

import { DialogFooter } from '@/components/ui/dialog'
import { Switch } from '@/components/ui/switch'
import { useMediaQuery } from '@/hooks/use-media-query'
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
    <Tag data-block="" aria-label={Tag === 'section' && typeof title === 'string' ? title : undefined} className={cn('flex min-w-0 flex-col gap-3 overflow-hidden rounded-xl bg-gs-bg p-3 text-sm text-gs-1000 shadow-gs-border', className)} {...props}>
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
    <Tag data-list-box="" className={cn('flex flex-col divide-y divide-gs-line overflow-hidden rounded-xl bg-gs-bg text-gs-1000 shadow-gs-border', className)} {...props}>
      {/* список у картці-формі — знову рядки з лініями (назва ліворуч), не поля форми */}
      <FormContext.Provider value={false}>
        <PairContext.Provider value={false}>{children}</PairContext.Provider>
      </FormContext.Provider>
    </Tag>
  )
}

/**
 * Рядок списку: поля 12px з усіх боків (власник 2026-12-03: від краю до вмісту — як між кнопками).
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
        'flex w-full flex-col gap-3 p-3 text-left',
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

/*
 * РЯДКИ ЯК У НАЛАШТУВАННЯХ CLAUDE (рішення власника 2026-12-04, ux-plan/rows-2026-12-04: «логіка розташування — як у тебе; не
 * подобається, що скрізь усе одне під одним»; до того — «назва зверху, два в ряд», 2026-12-03). Кожне налаштування, поле й
 * перемикач — РЯДОК: ліворуч назва (font-medium) і сіре пояснення під нею, праворуч — керування (поле, список, сегменти — колонка
 * 320px; перемикач, кнопка, час — своєї ширини). Рядки розділені тонкою лінією, поля рядка — 16px згори й знизу, без рамок і карток.
 * Що відкривається перемикачем — під ним з відступом 28px. Вузько (менше 576px — телефон, вузьке вікно): керування під назвою на
 * всю ширину; перемикач, кнопка й час (inline) лишаються праворуч.
 */
const FormContext = createContext(false)
const PairContext = createContext(false)

/**
 * Форма налаштувань — рядки (SettingRow, FieldRow, SwitchRow, ActionRow) через тонку лінію, без рамки й полів по боках.
 * plain — лишився для сумісності (рамки немає ніде).
 */
export function FormBox({ as: Tag = 'div', plain = false, className, children, ...props }) {
  void plain
  return (
    <FormContext.Provider value={true}>
      <Tag data-form-box="" className={cn('@container flex min-w-0 flex-col divide-y divide-gs-line text-gs-1000', className)} {...props}>
        {children}
      </Tag>
    </FormContext.Provider>
  )
}

/** Пов’язані поля (новий пароль + повтор, прізвище + ім’я) — кожне своїм рядком, через лінію. */
export function FieldPair({ className, children }) {
  return (
    <PairContext.Provider value={true}>
      <div className={cn('flex min-w-0 flex-col divide-y divide-gs-line', className)}>{children}</div>
    </PairContext.Provider>
  )
}

/** Пояснення під полем: 12px (у налаштуваннях 14px) сірим; tone="warning" — жовтим. */
function Hint({ tone, children }) {
  return <span className={cn('max-w-[42rem] text-xs', tone === 'warning' ? 'text-gs-amber-fg' : 'text-muted-foreground')}>{children}</span>
}

/**
 * РЯДОК НАЛАШТУВАННЯ — ОДИН для всіх сторінок налаштувань.
 * У картці-формі (FormBox): назва зверху (font-medium), під нею значення (поле, список, сегменти — на всю ширину стовпчика;
 * inline — коротке значення своєї ширини: кнопка, час, число), під значенням — пояснення (hint) сірим; wide — на всю ширину картки.
 * У списку (ListBox, рядки про щось): ліворуч назва й пояснення, праворуч значення в колонці 360px; вузько — під назвою на всю ширину;
 * inline — праворуч і на телефоні.
 *   htmlFor — id поля (назва — його підпис); tone="warning" — пояснення жовтим (чеки не фіскальні тощо);
 *   media — що стоїть перед назвою, коли рядок — про когось чи щось (фото профілю, значок програми, літери організації, значок
 *   пристрою); звичайному налаштуванню значок не потрібен; as — тег рядка (li у списку ul);
 *   children — що під рядком на всю ширину (помилка, вкладений список).
 */
export function SettingRow({ label, hint, htmlFor, control, inline = false, wide = false, tone, media, as: Tag = 'div', className, children }) {
  const Name = htmlFor ? 'label' : 'span'
  const text = (
    <div className="flex min-w-0 flex-1 flex-col gap-0.5">
      <Name htmlFor={htmlFor} className={cn('text-sm font-medium break-words', htmlFor && 'cursor-pointer')}>
        {label}
      </Name>
      {hint && <Hint tone={tone}>{hint}</Hint>}
    </div>
  )
  return (
    <Tag className={cn('flex flex-col gap-3 py-3', className)}>
      <div className={cn('flex min-h-10 gap-x-8 gap-y-3', inline ? 'items-center' : wide ? 'flex-col' : 'flex-col @xl:flex-row @xl:items-center')}>
        {media ? (
          <div className="flex min-w-0 flex-1 items-center gap-3">
            {media}
            {text}
          </div>
        ) : (
          text
        )}
        {/* поле, список, сегменти — колонка від 320px праворуч (ширша, лише коли сегментам тісно; вузько — на всю ширину під назвою) */}
        {control && <div className={cn('flex min-w-0 shrink-0 justify-end [&>:has(>[data-slot=segmented])]:w-full', !inline && !wide && '@xl:w-auto @xl:min-w-80 @xl:max-w-[60%]', wide && 'w-full')}>{control}</div>}
      </div>
      {children}
    </Tag>
  )
}

/**
 * Поле форми: назва зверху (optional — «· необов’язково» поруч з назвою), поле під нею, пояснення під полем, помилка — під
 * поясненням. Ставити в FormBox (поодиноке — половина ширини на ПК) чи у FieldPair. children — функція з атрибутами поля, як у FormField:
 *   <FieldRow id="x" label="Прізвище" error={…}>{(fieldProps) => <Input {...fieldProps} />}</FieldRow>
 */
export function FieldRow({ id, label, hint, optional, error, wide, children }) {
  const errorId = `${id}-error`
  return (
    <SettingRow
      label={
        optional ? (
          <>
            {label} <span className="text-xs font-normal text-muted-foreground">· необов’язково</span>
          </>
        ) : (
          label
        )
      }
      hint={hint}
      htmlFor={id}
      wide={wide}
      control={
        <div className="flex w-full min-w-0 flex-col gap-2" data-invalid={error ? true : undefined}>
          {children({ id, 'aria-invalid': error ? true : undefined, 'aria-describedby': error ? errorId : undefined })}
        </div>
      }
    >
      {error && (
        <p id={errorId} className="text-sm text-destructive">
          {error}
        </p>
      )}
    </SettingRow>
  )
}

/**
 * Кнопки рядка (control у SettingRow): своєї ширини, у картці-формі — ліворуч під назвою, у списку — праворуч;
 * вузько (телефон) — порівну на всю ширину.
 */
export function RowActions({ className, children }) {
  return <div className={cn('flex min-w-0 items-center gap-3 @max-xl:w-full @max-xl:[&>*]:flex-1', className)}>{children}</div>
}

/**
 * Рядок дії картки-форми — ОСТАННІМ: кнопка («Зберегти», «Змінити пароль», «Додати організацію») праворуч під лінією, ліворуч — стан
 * («Пароль змінено.»). На ПК кнопка стоїть там, де поля, які вона зберігає. На телефоні (до 640px) з form — id форми — кнопки
 * прикріплені внизу вікна, у нижній панелі (DialogFooter), як «Додати» в «Новому товарі» (власник 2026-12-07: «кнопка сохранить
 * должна быть внизу везде прикреплена на телефоне»); стан лишається під полями. form — бо кнопки вже поза <form>.
 */
export function ActionRow({ status, form, children }) {
  const phone = useMediaQuery('(max-width: 639.98px)')
  if (phone && form) {
    return (
      <>
        {status ? (
          <p role="status" className="py-3 text-sm text-muted-foreground">
            {status}
          </p>
        ) : (
          <p role="status" className="sr-only" />
        )}
        <DialogFooter className="[&>*]:w-full">
          {Children.map(children, (child) => (isValidElement(child) && child.props.form === undefined ? cloneElement(child, { form }) : child))}
        </DialogFooter>
      </>
    )
  }
  return (
    <div className="flex flex-wrap items-center justify-end gap-3 py-3">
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
    <div className={cn('flex min-h-10 items-center gap-3 py-3 text-sm', tone === 'warning' ? 'text-gs-amber-fg' : 'text-muted-foreground', className)}>
      {Icon && <Icon aria-hidden="true" className="size-4 shrink-0" />}
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  )
}

/**
 * Рядок-перемикач (як у налаштуваннях Claude, власник 2026-12-04): ліворуч назва й сіре пояснення, ПРАВОРУЧ — перемикач.
 * Натискається весь рядок; наведення підсвічує кільцем сам перемикач. description — сірий опис під назвою;
 * children — що відкривається під рядком, коли увімкнено (поле, сегменти, дні) — з відступом 28px ліворуч (вузько — без відступу).
 */
export function SwitchRow({ id, label, description, checked, onChange, disabled, icon, iconTone, children }) {
  return (
    <div className="@container flex min-w-0 flex-col gap-1 py-3">
      <label htmlFor={id} className={cn('group/row flex min-h-10 items-center gap-x-8 gap-y-3', disabled ? 'cursor-default' : 'cursor-pointer')}>
        <span className="flex min-w-0 flex-1 items-center gap-3">
          {icon && <IconBox icon={icon} tone={iconTone} />}
          {/* назва й пояснення — як у SettingRow (2px між ними) */}
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="text-sm font-medium break-words">{label}</span>
            {description && <span className="max-w-[42rem] text-xs text-muted-foreground">{description}</span>}
          </span>
        </span>
        <Switch id={id} checked={checked} disabled={disabled} onCheckedChange={onChange} className={cn('transition-shadow', !disabled && 'group-hover/row:ring-4 group-hover/row:ring-gs-line')} />
      </label>
      {children && <div className="flex min-w-0 flex-col @xl:pl-7">{children}</div>}
    </div>
  )
}
