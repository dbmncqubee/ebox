/**
 * Пункт навігації — ОДИН вигляд для лівої панелі (розділи, «Сповіщення», «Налаштування») і вкладок вікна
 * налаштувань (DESIGN.md, «Навігація»): 40px, заокруглення 12px (як кнопки; у вікні налаштувань за 8px від краю —
 * кут вікна 20 = 12 + 8, спільний центр), 15px напівжирний, значок 18px.
 * Спокійний — сірий значок, наведення — підкладка --btn-bg; вибраний — об’ємний (--btn-bg-hover + --lift) і зелений значок.
 */
export const NAV_ITEM =
  'flex h-10 w-full shrink-0 items-center gap-3 rounded-lg px-3 text-left text-nav font-medium text-foreground outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring [&_svg]:size-4.5 [&_svg]:shrink-0'
// наведення — легка підкладка кнопки; вибраний — об’ємний, як кнопка (рішення власника 2026-11-20)
export const NAV_ITEM_IDLE = 'hover:bg-(--btn-bg) [&_svg]:text-muted-foreground'
export const NAV_ITEM_ACTIVE = 'bg-(--btn-bg-hover) shadow-(--lift) [&_svg]:text-primary'
