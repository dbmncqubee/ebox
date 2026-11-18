/**
 * Помилки обміну з ДПС — спільні для програми (браузер) і каси на сервері (Node).
 *
 * FiscalError.code:
 *   UNREACHABLE — немає зв’язку з ДПС (мережа, 502/503/504, тайм-аут): можна перейти в офлайн;
 *     sent: true — документ міг дійти до сервера (відповіді немає);
 *   TSP — не вдалося поставити позначку часу на підпис (теж можна працювати офлайн);
 *   REJECTED — ДПС відмовила (dpsCode — код помилки сервера, текст — від сервера);
 *   NO_KEY — немає ключа КЕП.
 */

export class FiscalError extends Error {
  constructor(message, { code = 'UNKNOWN', dpsCode = null, status = 0, sent = false } = {}) {
    super(message)
    this.name = 'FiscalError'
    this.code = code
    this.dpsCode = dpsCode
    this.status = status
    this.sent = sent
  }
}

/** Помилка, з якою можна перейти в офлайн (сервер ДПС недоступний). */
export const canGoOffline = (error) => error?.code === 'UNREACHABLE' || error?.code === 'TSP'

export const UNREACHABLE_TEXT = 'Фіскальний сервер ДПС не відповідає'

/** «Код помилки: 7 CheckLocalNumberInvalid\r\nОпис» → { code: 7, text: 'Опис' }. */
export function parseDpsError(text) {
  const clean = String(text ?? '').trim()
  const match = clean.match(/Код помилки:\s*(\d+)[^\r\n]*[\r\n]+([\s\S]*)/i)
  if (match) return { code: Number(match[1]), text: match[2].trim() || clean }
  return { code: null, text: clean }
}
