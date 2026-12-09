import { Children, cloneElement, createContext, isValidElement, useContext } from 'react'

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
 * ПОЛЯ — НАЗВА НАД ПОЛЕМ (рішення власника 2026-12-09, варіант A1 «Ширше»: «мне не нравится то что текст и поля в 1 строке…
 * сперва текст с левой стороны а низу поле»; до того «колонка вроде бы нормально но почему так много пустого места»).
 * Форма (FormBox) — колонка до 960px, з 576px — сітка у 2 стовпці через 12px: поодиноке поле (SettingRow / FieldRow) — у свою
 * половину, пара (FieldPair) — по стовпцю на поле (3–4 поля — 3–4 стовпці), wide — на всю ширину. Між рядами 24px.
 * У полі: назва (14/500) → 8px → поле 40px → 8px → пояснення сірим → помилка. Перемикач (SwitchRow) — праворуч від своєї назви в
 * межах половини; те, що він відкриває, — під ним з відступом 28px. «Зберегти» (ActionRow) — під полями ліворуч; на телефоні — у
 * нижній панелі вікна. Вузько (до 576px) — усе одне під одним на всю ширину.
 * У СПИСКУ (ListBox: рядки про когось чи щось — пристрій, організація, принтер) — рядок «назва ліворуч, кнопка праворуч», полів там немає.
 */
const FormContext = createContext(false)
const PairContext = createContext(false)

/** Стовпців у парі: за кількістю полів, але не менше 2 (одне поле — половина, як поодиноке). */
const PAIR_COLS = { 2: '@[36rem]/form:grid-cols-2', 3: '@[36rem]/form:grid-cols-3', 4: '@[36rem]/form:grid-cols-4' }

/**
 * Форма: поля сіткою (див. вище). plain — лишився для сумісності (рамки немає ніде).
 */
export function FormBox({ as: Tag = 'div', plain = false, className, children, ...props }) {
  void plain
  return (
    <FormContext.Provider value={true}>
      <Tag data-form-box="" className={cn('@container/form min-w-0 text-gs-1000', className)} {...props}>
        <div className="flex max-w-[60rem] min-w-0 flex-col gap-6 @[36rem]/form:grid @[36rem]/form:grid-cols-2 @[36rem]/form:gap-x-3 [&>*]:col-span-2 @[36rem]/form:[&>[data-cell]]:col-span-1">
          {children}
        </div>
      </Tag>
    </FormContext.Provider>
  )
}

/** Пов’язані поля (прізвище + ім’я, новий пароль + повтор) — одним рядом, по стовпцю на поле; вузько — одне під одним. */
export function FieldPair({ className, children }) {
  const count = Children.toArray(children).filter(Boolean).length
  return (
    <PairContext.Provider value={true}>
      <div data-pair="" className={cn('grid min-w-0 gap-x-3 gap-y-6', PAIR_COLS[Math.min(4, Math.max(2, count))], className)}>
        {children}
      </div>
    </PairContext.Provider>
  )
}

/** Пояснення під полем: 12px (у налаштуваннях 14px) сірим; tone="warning" — жовтим. */
function Hint({ tone, children }) {
  return <span className={cn('max-w-[42rem] text-xs', tone === 'warning' ? 'text-gs-amber-fg' : 'text-muted-foreground')}>{children}</span>
}

/**
 * НАЛАШТУВАННЯ — одне на всі сторінки й вікна.
 * У формі (FormBox / FieldPair): назва зверху, під нею значення (поле, список, сегменти — на всю ширину свого стовпця; inline —
 * коротке значення своєї ширини: кнопка, час, число), під значенням — пояснення (hint); wide — на всю ширину форми.
 * У списку (ListBox): рядок «назва й пояснення ліворуч, кнопка праворуч» — для рядків про когось чи щось (media).
 *   htmlFor — id поля (назва — його підпис); tone="warning" — пояснення жовтим (чеки не фіскальні тощо);
 *   media — що стоїть перед назвою в рядку списку (фото, значок пристрою, літери організації); as — тег (li у списку ul);
 *   children — що під полем (помилка, вкладений список); invalid — назва червоним (у полі помилка).
 */
export function SettingRow({ label, hint, htmlFor, control, inline = false, wide = false, tone, media, invalid = false, as: Tag = 'div', className, children }) {
  const Name = htmlFor ? 'label' : 'span'
  const inForm = useContext(FormContext)
  const inPair = useContext(PairContext)
  if ((inForm || inPair) && !media) {
    return (
      <Tag data-cell={!wide && !inPair ? '' : undefined} className={cn('flex min-w-0 flex-col gap-2', className)}>
        <Name htmlFor={htmlFor} className={cn('flex min-h-6 items-center text-sm font-medium break-words', htmlFor && 'cursor-pointer', invalid && 'text-destructive')}>
          {label}
        </Name>
        {/* сегменти — пункти за довжиною напису, а не порівну: «До ближчого» не обрізається */}
        {control && (
          <div className={cn('flex min-w-0 [&_[data-slot=segmented]]:grid-flow-col [&_[data-slot=segmented]]:[grid-template-columns:none]!', inline ? 'min-h-10 items-center' : 'flex-col')}>{control}</div>
        )}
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
        {control && <div className={cn('flex min-w-0 shrink-0 justify-end', wide && 'w-full')}>{control}</div>}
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
            {label}&nbsp;<span className="text-xs font-normal text-muted-foreground">· необов’язково</span>
          </>
        ) : (
          label
        )
      }
      hint={hint}
      htmlFor={id}
      wide={wide}
      invalid={Boolean(error)}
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
 * Кнопки рядка (control у SettingRow): своєї ширини, у формі — ліворуч під назвою, у списку — праворуч;
 * вузько (телефон) — порівну на всю ширину.
 */
export function RowActions({ className, children }) {
  return <div className={cn('flex min-w-0 items-center gap-3 @max-xl:w-full @max-xl:[&>*]:flex-1', className)}>{children}</div>
}

/**
 * Дія форми — ОСТАННЬОЮ: кнопки («Зберегти», «Скасувати») під полями ліворуч — там, де закінчили читати; праворуч від них — стан
 * («Збережено»). На телефоні (до 640px) з form — id форми — кнопки прикріплені внизу вікна, у нижній панелі (DialogFooter), як
 * «Додати» в «Новому товарі» (власник 2026-12-07: «кнопка сохранить должна быть внизу везде прикреплена на телефоне»); стан
 * лишається під полями. form — бо кнопки вже поза <form>.
 */
export function ActionRow({ status, form, children }) {
  const phone = useMediaQuery('(max-width: 639.98px)')
  if (phone && form) {
    return (
      <>
        {status ? (
          <p role="status" className="text-sm text-muted-foreground">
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
    <div className="flex flex-wrap items-center gap-3">
      <div className="flex gap-3 max-sm:w-full max-sm:[&>*]:flex-1">{children}</div>
      <p role="status" className="min-w-0 flex-1 text-sm text-muted-foreground empty:hidden">
        {status}
      </p>
    </div>
  )
}

/** Примітка (порожньо, «Ще ніхто не почав роботу», текст-пояснення) — ліворуч, сірим. */
export function NoteRow({ icon: Icon, tone, className, children }) {
  const inForm = useContext(FormContext)
  return (
    <div className={cn('flex min-h-10 items-center gap-3 text-sm', !inForm && 'py-3', tone === 'warning' ? 'text-gs-amber-fg' : 'text-muted-foreground', className)}>
      {Icon && <Icon aria-hidden="true" className="size-4 shrink-0" />}
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  )
}

/**
 * Перемикач: назва й сіре пояснення ліворуч, ПРАВОРУЧ — перемикач; натискається весь рядок. У формі — у своїй половині (на всю
 * ширину вузько); children — що відкривається під ним, коли увімкнено (поле, сегменти, дні), з відступом 28px.
 */
export function SwitchRow({ id, label, description, checked, onChange, disabled, icon, iconTone, children }) {
  const inForm = useContext(FormContext)
  const row = (
    <label htmlFor={id} className={cn('group/row flex min-h-10 items-center gap-x-6 gap-y-3', disabled ? 'cursor-default' : 'cursor-pointer', inForm && children && '@[36rem]/form:max-w-[calc(50%-0.375rem)]')}>
      <span className="flex min-w-0 flex-1 items-center gap-3">
        {icon && <IconBox icon={icon} tone={iconTone} />}
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="text-sm font-medium break-words">{label}</span>
          {description && <span className="max-w-[42rem] text-xs text-muted-foreground">{description}</span>}
        </span>
      </span>
      <Switch id={id} checked={checked} disabled={disabled} onCheckedChange={onChange} className={cn('transition-shadow', !disabled && 'group-hover/row:ring-4 group-hover/row:ring-gs-line')} />
    </label>
  )
  if (inForm) {
    return (
      <div data-cell={!children ? '' : undefined} className="flex min-w-0 flex-col gap-6">
        {row}
        {/* те, що відкриває перемикач, — під ним з відступом 28px, у тій самій сітці половин */}
        {children && (
          <div className="flex min-w-0 flex-col gap-6 @[36rem]/form:grid @[36rem]/form:grid-cols-2 @[36rem]/form:gap-x-3 @[36rem]/form:pl-7 [&>*]:col-span-2 @[36rem]/form:[&>[data-cell]]:col-span-1">
            {children}
          </div>
        )}
      </div>
    )
  }
  return (
    <div className="@container flex min-w-0 flex-col gap-1 py-3">
      {row}
      {children && <div className="flex min-w-0 flex-col @xl:pl-7">{children}</div>}
    </div>
  )
}
