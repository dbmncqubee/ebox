/**
 * Пункт навігації — ОДИН вигляд для лівої панелі (розділи, «Сповіщення», «Налаштування») і вкладок вікна
 * налаштувань (DESIGN.md, «Навігація»): 40px, заокруглення 12px (як кнопки; у вікні налаштувань за 8px від краю —
 * кут вікна 20 = 12 + 8, спільний центр), 15px напівжирний, значок 18px.
 * Спокійний — сірий значок, наведення — підкладка --btn-bg; вибраний — об’ємний (--btn-bg-hover + --lift) і зелений значок.
 */
export const NAV_ITEM =
  'flex h-9 w-full shrink-0 items-center gap-2 overflow-hidden rounded-md px-3 text-left text-sm text-gs-900 transition-colors outline-hidden transition-[width,height,padding] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gs-blue [&_svg]:size-4 [&_svg]:shrink-0'
// вигляд «1 · Чіткі групи» (рішення власника 2026-12-03): спокійний — текст трохи приглушений, значок сірий; наведення — ледь світліше
// тло й основний колір тексту; вибраний — сіре тло (не помаранчеве), текст напівжирний, значок помаранчевий
export const NAV_ITEM_IDLE = 'text-gs-1000/85 [&_svg]:text-gs-900 hover:bg-gs-a100 hover:text-gs-1000'
export const NAV_ITEM_ACTIVE = 'bg-gs-a200 font-semibold text-gs-1000 [&_svg]:text-gs-accent'
