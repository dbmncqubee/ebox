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

/** Три-чотири дії зі словом унизу панелі (власник 2026-12-17: значок і текст) — в один ряд: проміжки 8px, поля кнопок 12px. */
export const PANEL_ACTIONS = 'flex items-center justify-end gap-2 [&_button]:has-[>svg]:px-3'
