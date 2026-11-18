/**
 * Пункт навігації — ОДИН вигляд для лівої панелі (розділи, «Сповіщення», «Налаштування») і вкладок вікна
 * налаштувань (DESIGN.md, «Навігація»): 40px, заокруглення 12px (як кнопки; у вікні налаштувань за 8px від краю —
 * кут вікна 20 = 12 + 8, спільний центр), 15px напівжирний, значок 18px.
 * Спокійний — сірий значок, наведення — тло raised/60; вибраний — тло raised і зелений значок.
 */
export const NAV_ITEM =
  'flex h-10 w-full shrink-0 items-center gap-3 rounded-lg px-3 text-left text-nav font-medium text-foreground outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring [&_svg]:size-4.5 [&_svg]:shrink-0'
export const NAV_ITEM_IDLE = 'hover:bg-raised/60 [&_svg]:text-muted-foreground'
export const NAV_ITEM_ACTIVE = 'bg-raised [&_svg]:text-primary'
