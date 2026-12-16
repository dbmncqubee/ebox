/**
 * Пункт навігації — ОДИН вигляд для лівої панелі (розділи, «Сповіщення», «Налаштування») і вкладок вікна
 * налаштувань (DESIGN.md, «Навігація»): 40px, заокруглення 12px (як кнопки; у вікні налаштувань за 8px від краю —
 * кут вікна 20 = 12 + 8, спільний центр), 15px напівжирний, значок 18px.
 * Спокійний — сірий значок, наведення — підкладка --btn-bg; вибраний — об’ємний (--btn-bg-hover + --lift) і зелений значок.
 */
export const NAV_ITEM =
  'flex h-10 w-full shrink-0 items-center gap-3 overflow-hidden rounded-ctl px-3.5 text-left text-sm text-gs-900 transition-colors outline-hidden transition-[width,height,padding] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gs-blue [&_svg]:size-4 [&_svg]:shrink-0'
// вигляд «1 · Чіткі групи» (рішення власника 2026-12-03): спокійний — текст трохи приглушений, значок сірий; наведення — ледь світліше
// тло й основний колір тексту; вибраний — сіре тло (не помаранчеве), текст напівжирний, значок помаранчевий
// палітра «Індиго» (власник 2026-12-04, макет ux-plan/layout-2026-12-04): вибраний — «пігулка» кольору акценту, текст і значок на ній — --gs-accent-fg
export const NAV_ITEM_IDLE = 'font-medium text-gs-1000 [&_svg]:text-gs-900 hover:bg-gs-a200 focus-visible:bg-gs-a200'
export const NAV_ITEM_ACTIVE = 'bg-gs-accent font-semibold text-gs-accent-fg [&_svg]:text-gs-accent-fg'
