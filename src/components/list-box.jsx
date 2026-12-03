import { createContext, useContext } from 'react'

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
 * КАРТКА-ФОРМА (рішення власника 2026-12-03, варіант «Б · два в ряд», ux-plan/form-rows-2026-12-03; DESIGN.md «Рядки форм — назва
 * зверху») — картка налаштувань чи форми, де рядки — поля й перемикачі: назва ЗВЕРХУ ліворуч, поле під нею, пояснення під полем.
 * Між полями ліній немає (16px), від краю картки 12px; пов’язані поля — по два в ряд (FieldPair), поодиноке поле на ПК — на
 * половину ширини; перемикач — ПЕРЕД назвою; кнопка форми — праворуч під лінією (ActionRow). Вузько (менше 576px картки,
 * телефон) — одна колонка. Списки про щось (організації, пристрої, каси, фото профілю) лишаються рядками з лініями (ListBox).
 */
const FormContext = createContext(false)
const PairContext = createContext(false)

/** Поодиноке поле картки-форми на ПК — половина ширини (як поле в парі: 12px між стовпчиками). */
const HALF = '@xl:w-[calc(50%-0.375rem)]'

/**
 * Картка-форма: рамка, як у ListBox, усередині — поля стовпчиком через 16px, 12px від краю.
 * plain — без своєї рамки: поля частиною іншої картки (каса: шапка з назвою → лінія → поля).
 */
export function FormBox({ as: Tag = 'div', plain = false, className, children, ...props }) {
  return (
    <FormContext.Provider value={true}>
      <Tag data-form-box="" className={cn('@container flex min-w-0 flex-col gap-4 p-3', !plain && 'rounded-xl bg-gs-bg text-gs-1000 shadow-gs-border', className)} {...props}>
        {children}
      </Tag>
    </FormContext.Provider>
  )
}

/** Два пов’язані поля в ряд (новий пароль + повтор, файл ключа + пароль ключа, прізвище + ім’я); вузько — одне під одним. */
export function FieldPair({ className, children }) {
  return (
    <PairContext.Provider value={true}>
      <div className={cn('grid min-w-0 items-start gap-x-3 gap-y-4 @xl:grid-cols-2', className)}>{children}</div>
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
  const inForm = useContext(FormContext)
  const inPair = useContext(PairContext)
  const Name = htmlFor ? 'label' : 'span'
  if (inForm && !media) {
    return (
      <Tag className={cn('flex min-w-0 flex-col gap-2', !inPair && !wide && HALF, className)}>
        <Name htmlFor={htmlFor} className={cn('text-sm font-medium break-words', htmlFor && 'cursor-pointer')}>
          {label}
        </Name>
        {control && <div className={cn('flex min-w-0 flex-col', inline && 'items-start')}>{control}</div>}
        {hint && <Hint tone={tone}>{hint}</Hint>}
        {children}
      </Tag>
    )
  }
  const text = (
    <div className="flex min-w-0 flex-1 flex-col gap-0.5">
      <Name htmlFor={htmlFor} className={cn('text-sm font-medium break-words', htmlFor && 'cursor-pointer')}>
        {label}
      </Name>
      {hint && <Hint tone={tone}>{hint}</Hint>}
    </div>
  )
  return (
    <Tag className={cn('flex flex-col gap-3', !inForm && 'p-3', className)}>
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
 * («Пароль змінено.»); на телефоні кнопка на всю ширину. Кнопка стоїть там, де поля, які вона зберігає, а не внизу вікна.
 */
export function ActionRow({ status, children }) {
  const inForm = useContext(FormContext)
  return (
    <div className={cn('flex flex-wrap items-center justify-end gap-3', inForm ? 'border-t border-gs-line pt-3' : 'p-3')}>
      <p role="status" className="min-w-0 flex-1 text-sm text-muted-foreground empty:hidden">
        {status}
      </p>
      <div className="flex gap-3 max-sm:w-full max-sm:[&>*]:flex-1">{children}</div>
    </div>
  )
}

/** Рядок-примітка в рамці (порожньо, «Ще ніхто не почав роботу», текст-пояснення) — ліворуч, сірим, як назва рядка. */
export function NoteRow({ icon: Icon, tone, className, children }) {
  const inForm = useContext(FormContext)
  return (
    <div className={cn('flex items-center gap-3 text-sm', inForm ? 'min-h-10' : 'min-h-16 p-3', tone === 'warning' ? 'text-gs-amber-fg' : 'text-muted-foreground', className)}>
      {Icon && <Icon aria-hidden="true" className="size-4 shrink-0" />}
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  )
}

/**
 * Рядок-перемикач (варіант «Б», власник 2026-12-03): перемикач ПЕРЕД назвою, як галочка, — назва й пояснення праворуч від нього,
 * нічого не стоїть окремо на іншому краю. Натискається весь рядок; наведення підсвічує кільцем сам перемикач. У картці-формі
 * (FormBox) — на всю ширину без власних полів, у списку (ListBox) — поля 12px. description — сірий опис під назвою;
 * children — що відкривається під рядком, коли увімкнено (поле, сегменти) — через 12px.
 */
export function SwitchRow({ id, label, description, checked, onChange, disabled, icon, iconTone, children }) {
  const inForm = useContext(FormContext)
  return (
    <div className={cn('flex min-w-0 flex-col gap-3', !inForm && 'p-3')}>
      <label htmlFor={id} className={cn('group/row flex items-start gap-3', disabled ? 'cursor-default' : 'cursor-pointer')}>
        {/* перемикач 28px: лише назва — посередині рядка 40px; з поясненням — урівень з назвою (центр перемикача = центр першого рядка) */}
        <Switch id={id} checked={checked} disabled={disabled} onCheckedChange={onChange} className={cn('transition-shadow', description ? 'mt-0' : 'mt-1.5', !disabled && 'group-hover/row:ring-4 group-hover/row:ring-gs-line')} />
        {icon && <IconBox icon={icon} tone={iconTone} className={description ? 'mt-1' : 'mt-2.5'} />}
        {/* назва й пояснення — як у SettingRow (2px між ними) */}
        <span className={cn('flex min-w-0 flex-1 flex-col gap-0.5', description ? 'pt-0.5' : 'min-h-10 justify-center')}>
          <span className="text-sm font-medium break-words">{label}</span>
          {description && <span className="max-w-[42rem] text-xs text-muted-foreground">{description}</span>}
        </span>
      </label>
      {children}
    </div>
  )
}
