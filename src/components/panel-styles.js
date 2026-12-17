/*
 * Права панель у стилі сайту (рішення власника 2026-11-22, варіант «А» з макетів): без карток, рядки — тонкими лініями,
 * як таблиці на сторінках (з 2026-12-10 — без ліній між рядками, варіант C). Спільні класи для всіх панелей (товар, чек, покупець, документ, звіт).
 */

/** Список «назва → значення»: <dl className={PANEL_DL}><dt/><dd/>…</dl> — назва сіра ліворуч, значення праворуч, без ліній. */
export const PANEL_DL =
  'grid grid-cols-[auto_minmax(0,1fr)] text-sm [&>dt]:py-2.5 [&>dt]:pr-4 [&>dt]:text-muted-foreground [&>dd]:py-2.5 [&>dd]:text-right [&>dd]:break-words'

/** Головні числа панелі (ціна і «Тут», сума чека): у ряд, лінія під ними. */
export const PANEL_STATS = 'flex items-end justify-between gap-3 pb-3 shadow-[inset_0_-1px_0_var(--gs-line)]'

/**
 * Список рядків у панелі (ListBox className): вміст — рівно від краю панелі, як і всі її рядки (власник 2026-12-16: «отступов … не
 * должно быть … в правой панели, они должны быть как везде»); тло наведення заходить на 8px за край вмісту
 * (рядок, що весь — кнопка; рядок із кнопкою праворуч стоїть рівно з рештою).
 */
export const PANEL_LIST = 'p-0 [&>li:has(>button:only-child)]:-mx-2'

/** Назва розділу панелі («Залишки», «Рух товару»): 13px, сіра. */
export const PANEL_HEADING = 'text-small font-medium text-muted-foreground'

/** Дії зі словом унизу панелі (власник 2026-12-17: значок і текст) — праворуч, через 12px; не вміщаються — рядком нижче. Поля кнопок 12px. */
export const PANEL_ACTIONS = 'flex flex-wrap items-center justify-end gap-3 [&_button]:has-[>svg]:px-3'

/**
 * Рядок списку на телефоні («Чеки», «Облік») — як рядок «Товарів»: без рамки, поля 12px збоку й 10px згори та знизу, тло лише під
 * пальцем, заокруглене 12px; між рядками 12px (pb-3 у li) (власник 2026-12-17: «Исправь все 12»).
 */
export const LIST_ROW =
  'flex w-full flex-col gap-1 rounded-md px-3 py-2.5 text-left [&_[data-variant=outline]]:px-0 outline-none transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-gs-blue [&:is(button)]:active:bg-gs-a100'
