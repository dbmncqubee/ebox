/**
 * Залишки рахує сервер за чеками й документами (server/stock.js), рухи з пристрою — лише для вигляду тут. Виняток — власник переносить
 * залишок БЕЗ документа («Винести в нову мережу», точку видалено): moveStock(fn) — такі рухи позначаються v: 2 і діють на сервері.
 */
let depth = 0

export function moveStock(fn) {
  depth += 1
  try {
    return fn()
  } finally {
    depth -= 1
  }
}

/** Чи йде зараз таке перенесення (lib/sync — позначка руху). */
export const movingStock = () => depth > 0
