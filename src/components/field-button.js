/*
 * Кнопка ВСЕРЕДИНІ поля (× пошуку, 👁 пароля, камера, «Копіювати», − / +) — ОДНА для всіх (рішення власника 2026-11-29: «кнопки в
 * полях — з усіх боків однакові відступи»; поле 40px — 2026-12-03): 32×32, від країв поля 4px згори, знизу й збоку, кругла,
 * як і саме поле (власник 2026-12-16), тло лише при наведенні й фокусі клавіатури (Tab). Поле лишає місце праворуч: одна кнопка — pr-10
 * (4 + 32 + 4), дві — pr-19.
 */
export const FIELD_BUTTON = 'size-8 shrink-0 rounded-full p-0 text-muted-foreground hover:bg-gs-a200 active:bg-gs-a200 hover:text-foreground focus-visible:bg-gs-a200 focus-visible:text-foreground dark:hover:bg-gs-a200'
/** Кнопка поверх поля (поле — relative): праворуч 4px, по центру висоти. Друга ліворуч від неї — right-10 (між ними 4px). */
export const FIELD_BUTTON_END = 'absolute top-1/2 right-1 -translate-y-1/2'
