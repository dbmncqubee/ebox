/*
 * Права панель у стилі сайту (рішення власника 2026-11-22, варіант «А» з макетів): без карток, рядки — тонкими лініями,
 * як таблиці на сторінках. Спільні класи для всіх панелей (товар, чек, покупець, документ, звіт).
 */

/** Список «назва → значення»: <dl className={PANEL_DL}><dt/><dd/>…</dl> — назва сіра ліворуч, значення праворуч, лінія під рядком. */
export const PANEL_DL =
  'grid grid-cols-[auto_minmax(0,1fr)] text-sm [&>dt]:py-2.5 [&>dt]:pr-4 [&>dt]:text-muted-foreground [&>dd]:py-2.5 [&>dd]:text-right [&>dd]:break-words [&>:is(dt,dd)]:shadow-[inset_0_-1px_0_var(--gs-alpha-400)] [&>:is(dt,dd):nth-last-child(-n+2)]:shadow-none'

/** Головні числа панелі (ціна і «Тут», сума чека): у ряд, лінія під ними. */
export const PANEL_STATS = 'flex items-end justify-between gap-3 pb-3 shadow-[inset_0_-1px_0_var(--gs-alpha-400)]'

/** Назва розділу панелі («Залишки», «Рух товару»): 13px, сіра. */
export const PANEL_HEADING = 'text-[13px] font-medium text-muted-foreground'
