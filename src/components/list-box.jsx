import { Children, cloneElement, createContext, isValidElement, useContext, useId } from 'react'

import { ChoiceCards } from '@/components/choice-cards'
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

/**
 * Список рядків у блоці: без ліній — рядки через 8px і 8px від країв блоку, тло наведення заокруглене 12px, як пункти
 * випадного списку (власник 2026-12-10, варіант C).
 */
export function ListBox({ as: Tag = 'div', className, children, ...props }) {
  return (
    <Tag data-list-box="" className={cn(// рядки — 8px від краю блоку й 8px від тла наведення до тексту (разом 16px, як пункти випадного списку)
      'flex flex-col gap-2 overflow-hidden rounded-xl bg-gs-bg p-2 text-gs-1000 shadow-gs-border [&>*]:rounded-md [&>*]:px-2 [&>li:has(>:is(button,a))]:px-0 [&>li>:is(button,a)]:rounded-md [&>li>:is(button,a)]:px-2', className)} {...props}>
      {/* список у картці-формі — знову рядки (назва ліворуч), не поля форми */}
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
 * ФОРМА — ОДНА КОЛОНКА НА ВСЮ ШИРИНУ (власник 2026-12-09, варіант B «Одна колонка»: «только сделай на всю ширину окна соблюдай
 * отступы! везде так сделай»; до того того ж дня — A1 «Ширше», сітка у 2 половини, від якої вікно ділилось навпіл: «я не хочу
 * чтобы экран делился … на 2 части»). Нічого не стоїть у половині вікна:
 *   поле (FieldRow, SettingRow з полем, списком, сегментами) — назва зверху (14/500) → 8px → поле 40px на всю ширину колонки (inline —
 *     своєї ширини: час, число) → 8px → пояснення сірим → помилка; поля — одне під одним, між ними 24px (FieldPair — теж одне під одним);
 *   перемикач (SwitchRow) — рядок на всю ширину: назва й пояснення ліворуч, перемикач у правому краю; те, що він відкриває, — під ним
 *     з відступом 28px;
 *   кнопки (SettingRow з RowActions: «Перевірити звук» → «Знайдено» / «Не знайдено») — так само: назва ліворуч, кнопки праворуч;
 *     вузько (до 576px) — кнопки під назвою, порівну на всю ширину;
 *   «Зберегти» (ActionRow) — під полями праворуч; на телефоні — у нижній панелі вікна.
 * Назва й ПОЛЕ ВВЕДЕННЯ поруч — ніколи (власник 2026-12-09: «не нравится что оно в ряд идет текст и поле»).
 * У СПИСКУ (ListBox: рядки про когось чи щось — пристрій, принтер) — рядок «назва ліворуч, кнопка праворуч», полів там немає.
 */
const FormContext = createContext(false)
const PairContext = createContext(false)

/** Форма: поля й рядки однією колонкою на всю ширину (див. вище). plain — лишився для сумісності (рамки немає ніде). */
export function FormBox({ as: Tag = 'div', plain = false, className, children, ...props }) {
  void plain
  return (
    <FormContext.Provider value={true}>
      <Tag data-form-box="" className={cn('@container/form flex min-w-0 flex-col gap-6 text-gs-1000', className)} {...props}>
        {children}
      </Tag>
    </FormContext.Provider>
  )
}

/** Пов’язані поля (прізвище + ім’я, новий пароль + повтор) — разом, одне під одним через 24px, як і решта полів форми. */
export function FieldPair({ className, children }) {
  // порожня пара (поля сховані) — нічого: інакше між сусідами зайві 24px
  if (!Children.toArray(children).length) return null
  return (
    <PairContext.Provider value={true}>
      <div data-pair="" className={cn('flex min-w-0 flex-col gap-6', className)}>
        {children}
      </div>
    </PairContext.Provider>
  )
}

/** Пояснення під полем: 12px (у налаштуваннях 14px) сірим; tone="warning" — жовтим. */
function Hint({ id, tone, children }) {
  return <span id={id} className={cn('max-w-[42rem] text-xs', tone === 'warning' ? 'text-gs-amber-fg' : 'text-muted-foreground')}>{children}</span>
}

/**
 * НАЛАШТУВАННЯ — одне на всі сторінки й вікна.
 * У формі (FormBox / FieldPair): назва зверху, під нею значення (поле, список, сегменти — на всю ширину форми; inline —
 * коротке значення своєї ширини: кнопка, час, число), під значенням — пояснення (hint); wide — на всю ширину форми.
 * У списку (ListBox): рядок «назва й пояснення ліворуч, кнопка праворуч» — для рядків про когось чи щось (media).
 *   htmlFor — id поля (назва — його підпис); tone="warning" — пояснення жовтим (чеки не фіскальні тощо);
 *   media — що стоїть перед назвою в рядку списку (фото, значок пристрою, літери організації); as — тег (li у списку ul);
 *   children — що під полем (помилка, вкладений список); invalid — назва червоним (у полі помилка).
 */
export function SettingRow({ label, hint, htmlFor, control, inline = false, wide = false, tone, media, invalid = false, as: Tag = 'div', className, children }) {
  const Name = htmlFor ? 'label' : 'span'
  const rowId = useId()
  // картки вибору: видима назва й пояснення рядка — їхні назва й опис для читачів екрана
  const cards = isValidElement(control) && control.type === ChoiceCards
  if (cards) control = cloneElement(control, { labelledBy: control.props.labelledBy ?? `${rowId}-name`, describedBy: hint ? `${rowId}-hint` : undefined })
  const nameId = cards ? `${rowId}-name` : undefined
  const hintId = cards && hint ? `${rowId}-hint` : undefined
  const inForm = useContext(FormContext)
  const inPair = useContext(PairContext)
  if ((inForm || inPair) && !media) {
    // кнопки — рядком: назва й пояснення ліворуч, кнопки в правому краю (вузько — під назвою на всю ширину)
    if (isValidElement(control) && control.type === RowActions) {
      return (
        <Tag className={cn('flex min-w-0 flex-col gap-2', className)}>
          <div className="flex min-h-10 flex-col gap-x-6 gap-y-3 @[36rem]/form:flex-row @[36rem]/form:items-center">
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <Name htmlFor={htmlFor} className={cn('text-sm font-medium break-words', invalid && 'text-destructive')}>
                {label}
              </Name>
              {hint && <Hint tone={tone}>{hint}</Hint>}
            </div>
            {control}
          </div>
          {children}
        </Tag>
      )
    }
    return (
      <Tag className={cn('flex min-w-0 flex-col gap-2', className)}>
        <Name id={nameId} htmlFor={htmlFor} className={cn('flex min-h-6 items-center text-sm font-medium break-words', htmlFor && 'cursor-pointer', invalid && 'text-destructive')}>
          {label}
        </Name>
        {/* сегменти — пункти за довжиною напису, а не порівну: «До ближчого» не обрізається */}
        {control && (
          <div className={cn('flex min-w-0 [&_[data-slot=segmented]]:grid-flow-col [&_[data-slot=segmented]]:[grid-template-columns:none]!', inline ? 'min-h-10 items-center' : 'flex-col')}>{control}</div>
        )}
        {hint && <Hint id={hintId} tone={tone}>{hint}</Hint>}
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
 * поясненням. Ставити в FormBox чи у FieldPair (на всю ширину форми). children — функція з атрибутами поля, як у FormField:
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
  const inForm = useContext(FormContext)
  return (
    <div className={cn('flex min-w-0 shrink-0 items-center gap-3', inForm ? '@max-[36rem]/form:w-full @max-[36rem]/form:[&>*]:flex-1' : '@max-xl:w-full @max-xl:[&>*]:flex-1', className)}>
      {children}
    </div>
  )
}

/**
 * Дія форми — ОСТАННЬОЮ: кнопки («Зберегти», «Скасувати») під полями праворуч (власник 2026-12-09); ліворуч від них — стан
 * («Збережено»). На телефоні (до 640px) з form — id форми — кнопки прикріплені внизу вікна, у нижній панелі (DialogFooter), як
 * «Додати» в «Новому товарі» (власник 2026-12-07: «кнопка сохранить должна быть внизу везде прикреплена на телефоне»); стан
 * лишається під полями. form — бо кнопки вже поза <form>.
 */
export function ActionRow({ status, form, inline = false, children }) {
  const phone = useMediaQuery('(max-width: 639.98px)')
  // inline — не у вікні (сторінка за посиланням): кнопка лишається під полями
  if (phone && form && !inline) {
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
  // кнопки — у правому краю під полями, стан — ліворуч від них (власник 2026-12-09: «кнопки … всегда справа а не слева»)
  return (
    <div className="flex flex-wrap items-center justify-end gap-3">
      <p role="status" className="min-w-0 flex-1 text-sm text-muted-foreground empty:hidden">
        {status}
      </p>
      <div className="flex gap-3 max-sm:w-full max-sm:[&>*]:flex-1">{children}</div>
    </div>
  )
}

/** Примітка (порожньо, «Ще ніхто не почав роботу», текст-пояснення) — ліворуч, сірим. */
export function NoteRow({ icon: Icon, tone, className, children }) {
  const inForm = useContext(FormContext)
  return (
    // у формі — як пояснення під полем (той самий розмір, без своєї висоти 40px), щоб не випиналась (власник 2026-12-10)
    <div className={cn('flex items-center gap-3', inForm ? 'text-xs' : 'min-h-10 py-3 text-sm', tone === 'warning' ? 'text-gs-amber-fg' : 'text-muted-foreground', className)}>
      {Icon && <Icon aria-hidden="true" className="size-4 shrink-0" />}
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  )
}

/**
 * Перемикач: назва й сіре пояснення ліворуч, ПРАВОРУЧ — перемикач; натискається весь рядок. У формі — рядок на всю ширину форми,
 * перемикач у правому краю; children — що відкривається під ним, коли увімкнено (поле, сегменти, дні), рівно під ним, без зсуву
 * (власник 2026-12-09: «елемент не сразу снизу а сдвинут вправо исправь везде»).
 */
export function SwitchRow({ id, label, description, checked, onChange, disabled, icon, iconTone, children }) {
  const inForm = useContext(FormContext)
  const row = (
    <label htmlFor={id} className={cn('group/row flex min-h-10 items-center gap-x-6 gap-y-3', disabled ? 'cursor-default' : 'cursor-pointer')}>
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
      <div className="flex min-w-0 flex-col gap-6">
        {row}
        {/* те, що відкриває перемикач, — рівно під ним, одне під одним */}
        {children && <div className="flex min-w-0 flex-col gap-6">{children}</div>}
      </div>
    )
  }
  return (
    <div className="@container flex min-w-0 flex-col gap-1 py-3">
      {row}
      {children && <div className="flex min-w-0 flex-col">{children}</div>}
    </div>
  )
}
