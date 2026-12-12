/**
 * Замки між касами й документами обліку в пам’яті сервера (одна копія сервера — як і черга каси inQueue): ключ «stock:мережа:точка»
 * бере і продаж (server/cash.js — перевірка залишку до ДПС і запис), і документ, що забирає товар з точки (server/sync.js push —
 * списання, повернення постачальнику, відправлене переміщення). Тож списання не «вклиниться» між перевіркою продажу й записом чека.
 * Порядок: спершу ці замки, потім загальний замок бази 4242 — завжди так, тому взаємного очікування немає.
 */
const locks = new Map()
export async function underLocks(keys, action) {
  const releases = []
  try {
    // завжди в одному порядку — двоє з тими самими ключами не чекатимуть одне одного по колу
    for (const key of [...new Set(keys)].sort()) {
      const previous = locks.get(key) ?? Promise.resolve()
      let release
      const mine = new Promise((resolve) => (release = resolve))
      const tail = previous.then(() => mine)
      locks.set(key, tail)
      releases.push(() => {
        release()
        if (locks.get(key) === tail) locks.delete(key)
      })
      await previous
    }
    return await action()
  } finally {
    for (const release of releases.reverse()) release()
  }
}
