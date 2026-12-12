// Помилки ДПС людською мовою (server/fiscal/errors.js) — без сервера й мережі.
//   node scripts/dps-errors-selftest.mjs
// Власник 2026-12-12: «Ошибки налоговой понятным языком: что случилось и что делать».
import assert from 'node:assert/strict'

import { dpsMessage, explainDps } from '../server/fiscal/errors.js'
import { FiscalError, parseDpsError, UNREACHABLE_TEXT } from '../src/lib/fiscal/errors.js'

let passed = 0
const check = (name, fn) => {
  try {
    fn()
    passed++
  } catch (error) {
    console.error(`✗ ${name}`)
    throw error
  }
}

/** Як server/fiscal/transport.js: тіло відповіді /doc «Код помилки: N Name\r\nТекст» → FiscalError REJECTED. */
const rejectedDoc = (body, status = 400) => {
  const e = parseDpsError(body)
  return new FiscalError(e.text || `ДПС відповіла помилкою ${status}`, { code: 'REJECTED', dpsCode: e.code, status })
}
/** Як transport.js для /cmd?resultAsJson=true: { ErrorCode, ErrorMessage } з HTTP 200. */
const rejectedCmd = (code, message) => new FiscalError(message, { code: 'REJECTED', dpsCode: code })

/** [назва, помилка, очікуваний код, частина підказки] */
const CASES = [
  ['зміну вже відкрито (4)', rejectedDoc('Код помилки: 4 ShiftAlreadyOpened\r\nЗміну вже відкрито'), 'SHIFT_OPEN', /Закрийте її там, де відкривали/],
  ['зміну не відкрито (5)', rejectedDoc('Код помилки: 5 ShiftNotOpened\r\nЗміну не відкрито'), 'SHIFT_CLOSED', /відкрийте нову/],
  ['спершу Z-звіт (6)', rejectedDoc('Код помилки: 6 LastDocumentMustBeZRep\r\nСпершу Z-звіт'), 'Z_FIRST', /Закрити зміну/],
  ['локальний номер (7)', rejectedDoc('Код помилки: 7 CheckLocalNumberInvalid\r\nОчікується локальний номер 12, отримано 11'), 'LOCAL_NUMBER', /інша програма/],
  ['Z-звіт уже є (8)', rejectedDoc('Код помилки: 8 ZRepAlreadyRegistered\r\nZ-звіт уже зареєстровано'), 'Z_DONE', /продовжить/],
  ['касира не додано (401)', new FiscalError('Немає доступу до ПРРО', { code: 'REJECTED', status: 401 }), 'NOT_CASHIER', /Власнику: додайте цього касира до ПРРО в кабінеті ДПС/],
  ['касира не зареєстровано (текст)', rejectedCmd(1, 'Особа, яка підписала документ, не є касиром ПРРО 4000012345'), 'NOT_CASHIER', /Оновити з ДПС/],
  ['ключ прострочено', rejectedDoc('Код помилки: 12 CryptographyError\r\nТермін дії сертифіката підписувача закінчився'), 'KEY_EXPIRED', /новий ключ/],
  ['сертифікат скасовано', rejectedCmd(12, 'Сертифікат підписувача скасовано (відкликано) АЦСК'), 'KEY_EXPIRED', /Ключ касира/],
  ['ПРРО не знайдено (404)', new FiscalError('Not Found', { code: 'REJECTED', status: 404 }), 'PRRO_UNKNOWN', /фіскальний номер ПРРО/],
  ['ПРРО скасовано', rejectedCmd(1, 'ПРРО з фіскальним номером 4000012345 скасовано'), 'PRRO_CLOSED', /новий ПРРО/],
  ['ПРРО заблоковано', rejectedCmd(1, 'ПРРО 4000012345 заблоковано'), 'PRRO_BLOCKED', /офлайн/],
  ['ліміт офлайну', rejectedDoc('Код помилки: 10 PackageValidationError\r\nПеревищено допустиму тривалість роботи в режимі офлайн (168 год на місяць)'), 'OFFLINE_LIMIT', /сам передасть офлайн-документи/],
  ['документ уже є', rejectedCmd(1, 'Документ з таким UID вже зареєстровано'), 'DUPLICATE', /Не проводьте його вдруге/],
  ['невірний підпис (12)', rejectedDoc('Код помилки: 12 CryptographyError\r\nПомилка перевірки підпису'), 'SIGNATURE', /Ключ касира/],
  ['ДПС не відповідає', new FiscalError(UNREACHABLE_TEXT, { code: 'UNREACHABLE', status: 503, sent: true }), 'UNREACHABLE', /Повторіть за хвилину/],
  ['ДПС перевантажена (429)', new FiscalError('Too Many Requests', { code: 'REJECTED', status: 429 }), 'BUSY', /хвилину/],
  ['ДПС зайнята іншим запитом', rejectedCmd(1, 'Наразі триває обробка іншого запиту'), 'BUSY', /хвилину/],
  ['збій ДПС (500)', new FiscalError('Internal Server Error', { code: 'REJECTED', status: 500 }), 'DPS_FAILURE', /кілька хвилин/],
  ['час не збігається', rejectedCmd(9, 'Дата та час документа відрізняються від часу сервера більш ніж на 5 хвилин'), 'TIME', /на пристрої нічого міняти не треба/],
  ['помилка XML (9)', rejectedDoc('Код помилки: 9 DocumentValidationError\r\nCHECK/CHECKHEAD/ORDERDATE: «2026» не відповідає dateType'), 'XML', /ORDERDATE/],
  ['зміна понад 24 години', rejectedCmd(1, 'Тривалість зміни перевищує 24 години'), 'SHIFT_24H', /Закрийте зміну \(Z-звіт\)/],
  ['позначка часу (TSP)', new FiscalError('Не вдалося отримати позначку часу на підпис', { code: 'TSP' }), 'TSP', /центру сертифікації/],
  ['немає ключа на сервері', new FiscalError('Ключ КЕП касира не знайдено на сервері', { code: 'NO_KEY' }), 'NO_KEY', /Ключ касира/],
  ['офлайн ще недоступний', new FiscalError('ДПС не відповідає, а офлайн режим…', { code: 'OFFLINE_UNAVAILABLE' }), 'OFFLINE_UNAVAILABLE', /першого документа/],
]

for (const [name, error, code, hint] of CASES) {
  check(name, () => {
    const info = explainDps(error)
    assert.equal(info.code, code, `${name}: ${JSON.stringify(info)}`)
    assert.ok(info.title && !/^Податкова відповіла/.test(info.title), `${name}: заголовок ${info.title}`)
    assert.match(info.hint, hint, `${name}: підказка ${info.hint}`)
    // одне повідомлення для клієнта: «що сталося. що робити.», без подвійних крапок
    const message = dpsMessage(error)
    assert.ok(message.startsWith(info.title.replace(/[.\s]+$/, '')) && message.includes(info.hint), `${name}: ${message}`)
    assert.ok(!/\.\./.test(message), `${name}: подвійна крапка — ${message}`)
  })
}

check('невідома відповідь ДПС — дослівно з «Податкова відповіла:»', () => {
  const error = rejectedCmd(1, 'Щось зовсім нове від податкової.')
  const info = explainDps(error)
  assert.equal(info.code, 'UNKNOWN')
  assert.equal(info.title, 'Податкова відповіла: Щось зовсім нове від податкової.')
  assert.ok(info.hint)
  assert.equal(dpsMessage(error), `Податкова відповіла: Щось зовсім нове від податкової. ${info.hint}`)
})

check('невідома відповідь без тексту — статус', () => {
  const info = explainDps(new FiscalError('', { code: 'REJECTED', status: 418 }))
  assert.equal(info.title, 'Податкова відповіла: помилка 418')
})

check('просто текст ДПС (рядок) — теж слова податкової', () => {
  assert.equal(explainDps('Невідома халепа').title, 'Податкова відповіла: Невідома халепа')
  assert.equal(explainDps('Зміну вже відкрито').code, 'SHIFT_OPEN')
})

check('своя помилка EBox (не ДПС) — без «Податкова відповіла»', () => {
  const info = explainDps(new FiscalError('Офлайн документ №3 сесії 501 не знайдено', { code: 'LOST' }))
  assert.equal(info.title, 'Офлайн документ №3 сесії 501 не знайдено')
  assert.equal(dpsMessage(new FiscalError('Офлайн документ №3 сесії 501 не знайдено', { code: 'LOST' })), 'Офлайн документ №3 сесії 501 не знайдено')
})

check('ApiError з dps-command.js (code DPS_…) — так само', () => {
  assert.equal(explainDps({ code: 'DPS_UNREACHABLE', message: 'Фіскальний сервер ДПС не відповідає. Спробуйте пізніше.' }).code, 'UNREACHABLE')
  assert.equal(explainDps({ code: 'REJECTED', message: 'Немає доступу до ПРРО', status: 401 }).code, 'NOT_CASHIER')
})

check('чиста функція: null і порожнє не ламають', () => {
  assert.ok(explainDps(null).title)
  assert.ok(explainDps(undefined).title)
  assert.ok(dpsMessage({}))
})

check('дуже довгий текст ДПС обрізано', () => {
  const info = explainDps(rejectedCmd(1, 'а'.repeat(1000)))
  assert.ok(info.title.length < 340, String(info.title.length))
})

console.log(`Помилки ДПС людською мовою: ${passed} перевірок — усе гаразд`)
