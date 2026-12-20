/**
 * Помилки ДПС людською мовою (власник 2026-12-12: «Ошибки налоговой понятным языком: что случилось и что делать»).
 *
 * explainDps(error) → { code, title, hint, text }
 *   error — FiscalError (src/lib/fiscal/errors.js: code, dpsCode, status, message), ApiError чи просто текст ДПС;
 *   code  — наш короткий ключ (SHIFT_OPEN, NOT_CASHIER, …; UNKNOWN — не впізнали);
 *   title — що сталося, коротко; hint — що робити, одним реченням (може бути порожнім);
 *   text  — оригінальний текст (для журналу сервера).
 * dpsMessage(error) → «title. hint» — один рядок для error.message: клієнт показує лише його (окремого місця для підказки немає).
 *
 * Порядок: спершу точні коди ДПС (4–8) і стан зв’язку, потім текст відповіді (він точніший за загальні коди 9 / 401 / 404),
 * потім загальні коди й статуси, потім помилки самого EBox (TSP, NO_KEY…). Не впізнали відповідь ДПС — показуємо її
 * дослівно з «Податкова відповіла:», щоб було видно, чиї це слова. Чиста функція: без мережі, бази й стану.
 */

const OWNER_REFRESH = 'натисніть «Оновити з ДПС» у налаштуваннях кас'
// ключі КЕП — лише в організаціях власника (ключ касира прибрано 2026-12-20)
const KEYS_PLACE = '«Налаштування акаунта › Організації»'

const clip = (text, max = 300) => (text.length > max ? `${text.slice(0, max - 1)}…` : text)

/**
 * Правила по черзі: перше, що підійшло, і є поясненням. when(e) — e = { kind, dpsCode, status, text }, де kind — код FiscalError
 * (REJECTED — відмова ДПС; UNREACHABLE, TSP, NO_KEY… — помилки зв’язку чи самого EBox).
 */
const RULES = [
  /* ---------- зв’язок і перевантаження ---------- */
  {
    code: 'UNREACHABLE',
    when: (e) => e.kind === 'UNREACHABLE' || [502, 503, 504].includes(e.status),
    title: 'Сервер ДПС не відповідає',
    hint: 'Повторіть за хвилину — ДПС часом буває недоступна, з вашим інтернетом усе гаразд.',
  },
  {
    code: 'BUSY',
    when: (e) => e.status === 429 || /обробка іншого запиту|too many requests|забагато запитів/iu.test(e.said),
    title: 'ДПС зараз перевантажена',
    hint: 'Повторіть за хвилину.',
  },

  /* ---------- точні коди ДПС ---------- */
  {
    code: 'SHIFT_OPEN',
    when: (e) => e.dpsCode === 4 || /ShiftAlreadyOpened|змін\p{L}*\s+(вже|уже)\s+відкрит/iu.test(e.said),
    title: 'У ДПС на цьому ПРРО вже відкрита зміна',
    hint: 'Закрийте її там, де відкривали (інша програма чи пристрій), і відкрийте зміну тут знову.',
  },
  {
    code: 'SHIFT_CLOSED',
    when: (e) => e.dpsCode === 5 || /ShiftNotOpened|змін\p{L}*\s+не\s+відкрит/iu.test(e.said),
    title: 'У ДПС зміну на цьому ПРРО не відкрито',
    hint: 'Закрийте зміну в EBox, відкрийте нову й проведіть чек ще раз.',
  },
  {
    code: 'Z_FIRST',
    when: (e) => e.dpsCode === 6 || /LastDocumentMustBeZRep/iu.test(e.said),
    title: 'ДПС чекає Z-звіт перед закриттям зміни',
    hint: 'Натисніть «Закрити зміну» ще раз — EBox спершу надішле Z-звіт.',
  },
  {
    code: 'LOCAL_NUMBER',
    when: (e) => e.dpsCode === 7 || /CheckLocalNumberInvalid|локальн\p{L}*\s+номер/iu.test(e.said),
    title: 'Номер документа не збігся з нумерацією ДПС',
    hint: 'Повторіть дію; якщо помилка лишається — цим ПРРО, найпевніше, користується ще інша програма, закрийте там зміну.',
  },
  {
    code: 'Z_DONE',
    when: (e) => e.dpsCode === 8 || /ZRepAlreadyRegistered|z-звіт\p{L}*\s+(вже|уже)/iu.test(e.said),
    title: 'Z-звіт цієї зміни вже є в ДПС',
    hint: 'Натисніть «Закрити зміну» ще раз — EBox продовжить з цього місця.',
  },

  /* ---------- за текстом відповіді ---------- */
  {
    code: 'KEY_EXPIRED',
    when: (e) =>
      /(сертифікат|ключ|КЕП|certificate)/iu.test(e.said) &&
      /((термін|строк)\p{L}*[^.]{0,30}(закінч|минув|сплив)|прострочен|нечинн|не\s+чинн|недійсн|скасован|заблокован|відкликан|revoked|expired)/iu.test(e.said),
    title: 'Ключ КЕП прострочений або скасований',
    hint: `Власнику: отримайте новий ключ у центрі сертифікації й завантажте його в ${KEYS_PLACE}.`,
  },
  {
    code: 'NOT_CASHIER',
    when: (e) =>
      /не\s+є\s+касир|касир\p{L}*[^.]{0,60}(не\s+зареєстр|не\s+знайден|не\s+призначен|не\s+додан|відсутн)|немає\s+доступу|доступ\p{L}*\s+заборон|access\s+denied|unauthori[sz]ed/iu.test(e.said),
    title: 'Цього касира не додано до ПРРО в ДПС',
    hint: `Власнику: додайте цього касира до ПРРО в кабінеті ДПС і ${OWNER_REFRESH}.`,
  },
  {
    code: 'PRRO_CLOSED',
    when: (e) => /(ПРРО|РРО|реєстратор)[^.]{0,60}(скасован|анульован|знят\p{L}*\s+з\s+(реєстрац|облік)|припинен)/iu.test(e.said),
    title: 'Цей ПРРО скасовано в ДПС',
    hint: `Власнику: зареєструйте новий ПРРО в кабінеті ДПС і ${OWNER_REFRESH}.`,
  },
  {
    code: 'OFFLINE_LIMIT',
    when: (e) =>
      /(офлайн|offline)[^.]{0,80}(перевищ|вичерпан|ліміт|понад|більше\s+(ніж|за))|(перевищ|вичерпан)[^.]{0,60}(офлайн|offline)|(36|168)\s*год/iu.test(e.said),
    title: 'Вичерпано дозволений час роботи в офлайн-режимі',
    hint: 'Щойно ДПС відповідатиме, EBox сам передасть офлайн-документи; до нового місяця ДПС може тримати ПРРО заблокованим.',
  },
  {
    code: 'PRRO_BLOCKED',
    when: (e) => /(ПРРО|РРО|реєстратор)[^.]{0,60}(заблокован|блокуван)|(заблокован|блокуван)[^.]{0,40}(ПРРО|РРО|реєстратор)/iu.test(e.said),
    title: 'ДПС заблокувала цей ПРРО',
    hint: 'Найчастіше — через перевищення офлайн-режиму: EBox передасть офлайн-документи сам, а якщо блокування не зникне — власнику варто звернутися до ДПС.',
  },
  {
    code: 'PRRO_UNKNOWN',
    when: (e) =>
      /(ПРРО|РРО|реєстратор)[^.]{0,60}(не\s+знайден|не\s+зареєстр|не\s+існує|відсутн)|фіскальн\p{L}*\s+номер\p{L}*[^.]{0,60}(не\s+знайден|не\s+зареєстр|не\s+існує)/iu.test(e.said),
    title: 'ДПС не знає цього ПРРО',
    hint: `Власнику: перевірте фіскальний номер ПРРО в кабінеті ДПС і ${OWNER_REFRESH}.`,
  },
  {
    code: 'SHIFT_24H',
    when: (e) => /24\s*(год|hour)|більше\s+доби|понад\s+добу|тривалість\s+зміни/iu.test(e.said),
    title: 'Зміна триває понад 24 години',
    hint: 'Закрийте зміну (Z-звіт) і відкрийте нову.',
  },
  {
    code: 'DUPLICATE',
    when: (e) => /(вже|уже)\s+(зареєстрован|існу|прийнят)|дублікат|duplicate|з\s+таким\s+(номером|UID|ідентифікатором)[^.]{0,40}(вже|уже|існу)/iu.test(e.said),
    title: 'Такий документ уже є в ДПС',
    hint: 'Не проводьте його вдруге — перевірте в «Чеках», найпевніше, його вже зареєстровано.',
  },
  {
    code: 'TIME',
    when: (e) => /(час|дат)\p{L}*[^.]{0,60}(відрізня|розбіжн|розходж|не\s+збіга|синхрон|майбутн)|(час|дата)\s+(сервера|ДПС)/iu.test(e.said),
    title: 'Час документа не збігається з часом ДПС',
    hint: 'Повторіть за хвилину — час ставить сервер EBox, на пристрої нічого міняти не треба.',
  },
  {
    code: 'SIGNATURE',
    when: (e) => e.dpsCode === 12 || /CryptographyError|криптограф|підпис\p{L}*[^.]{0,40}(невірн|недійсн|не\s+пройш|помилк|пошкодж)|(невірн|недійсн|помилк)\p{L}*[^.]{0,20}підпис/iu.test(e.said),
    title: 'ДПС не прийняла підпис документа',
    hint: `Власнику: завантажте ключ ще раз у ${KEYS_PLACE}; якщо не допоможе — отримайте новий ключ.`,
  },

  /* ---------- загальні коди й статуси ДПС ---------- */
  {
    code: 'NOT_CASHIER',
    when: (e) => e.status === 401 || e.status === 403,
    title: 'Цього касира не додано до ПРРО в ДПС',
    hint: `Власнику: додайте цього касира до ПРРО в кабінеті ДПС і ${OWNER_REFRESH}.`,
  },
  {
    code: 'PRRO_UNKNOWN',
    when: (e) => e.status === 404,
    title: 'ДПС не знає цього ПРРО',
    hint: `Власнику: перевірте фіскальний номер ПРРО в кабінеті ДПС і ${OWNER_REFRESH}.`,
  },
  {
    code: 'XML',
    when: (e) => e.dpsCode === 9 || /DocumentValidationError/iu.test(e.said),
    title: 'ДПС не прийняла документ: помилка в його даних',
    hint: (e) => `Перевірте назви й реквізити товарів у чеку і повторіть${e.detail ? ` (ДПС: «${clip(e.detail, 160)}»)` : ''}.`,
  },
  {
    code: 'PACKAGE',
    when: (e) => e.dpsCode === 10 || /PackageValidationError/iu.test(e.said),
    title: 'ДПС не прийняла офлайн-документи',
    hint: 'Наступний чек або закриття зміни надішле їх ще раз; якщо не минає — закрийте зміну.',
  },
  {
    code: 'BAD_QUERY',
    when: (e) => e.dpsCode === 11 || /InvalidQueryParameter/iu.test(e.said),
    title: 'ДПС не зрозуміла запит',
    hint: 'Оновіть сторінку й повторіть дію.',
  },
  {
    code: 'DPS_FAILURE',
    when: (e) => e.status >= 500,
    title: 'Збій на боці ДПС',
    hint: 'Повторіть за кілька хвилин.',
  },

  /* ---------- помилки самого EBox під час роботи з ДПС ---------- */
  {
    code: 'TSP',
    when: (e) => e.kind === 'TSP',
    title: 'Не вдалося поставити позначку часу на підпис',
    hint: 'Сервер центру сертифікації ключа не відповідає — повторіть за хвилину.',
  },
  {
    code: 'NO_KEY',
    when: (e) => e.kind === 'NO_KEY',
    title: 'Ключа КЕП немає на сервері EBox',
    hint: `Власнику: додайте ключ у ${KEYS_PLACE}.`,
  },
  {
    code: 'SIGN',
    when: (e) => e.kind === 'SIGN',
    title: (e) => e.text || 'Не вдалося підписати документ ключем КЕП',
    hint: `Власнику: завантажте ключ ще раз у ${KEYS_PLACE}.`,
  },
  {
    code: 'OFFLINE_UNAVAILABLE',
    when: (e) => e.kind === 'OFFLINE_UNAVAILABLE',
    title: 'ДПС не відповідає, а офлайн-режим для цієї каси ще недоступний',
    hint: 'Повторіть за хвилину — офлайн стане доступним після першого документа, який прийме ДПС.',
  },
  {
    code: 'BAD_RESPONSE',
    when: (e) => e.kind === 'BAD_RESPONSE',
    title: 'ДПС відповіла незрозуміло',
    hint: 'Повторіть за хвилину.',
  },
]

/** Чи це слова ДПС (відмова сервера), а не помилка самого EBox. */
const fromDps = (e) => e.kind === 'REJECTED' || e.dpsCode != null || e.status > 0

/** Помилка ДПС → { code, title, hint, text }. */
export function explainDps(error) {
  const raw = typeof error === 'string' ? { message: error } : (error ?? {})
  const text = String(raw.message ?? '').trim()
  const dpsCode = raw.dpsCode == null || raw.dpsCode === '' ? null : Number(raw.dpsCode)
  const e = {
    // ApiError з dps-command.js має code «DPS_…» — відкидаємо префікс
    kind: typeof error === 'string' ? 'REJECTED' : String(raw.code ?? '').replace(/^DPS_/, ''),
    dpsCode: Number.isFinite(dpsCode) ? dpsCode : null,
    status: Number(raw.status) || 0,
    text,
    // текст, який перевіряють правила, — лише слова ДПС (свої тексти EBox, напр. «Ключ КЕП касира не знайдено», не плутаємо з відмовою ДПС)
    said: '',
    // деталь для XML: текст ДПС без «Код помилки: 9 …» і без загальної назви
    detail: text.replace(/^Код помилки:[^\r\n]*[\r\n]*/i, '').replace(/^DocumentValidationError\s*/i, '').trim(),
  }
  if (fromDps(e)) e.said = text
  const rule = RULES.find((r) => r.when(e))
  if (rule) {
    const pick = (v) => (typeof v === 'function' ? v(e) : v)
    return { code: rule.code, title: pick(rule.title), hint: pick(rule.hint), text }
  }
  if (fromDps(e)) {
    return {
      code: 'UNKNOWN',
      title: `Податкова відповіла: ${clip(text || (e.status ? `помилка ${e.status}` : 'помилка без опису'))}`,
      hint: 'Якщо повтор не допоможе — покажіть цей текст власнику магазину.',
      text,
    }
  }
  // своя помилка EBox (не ДПС) — текст уже для людини
  return { code: 'UNKNOWN', title: text || 'Не вдалося виконати дію з ДПС', hint: '', text }
}

/** «Що сталося. Що робити.» — один рядок для error.message. */
export function dpsMessage(error) {
  const { title, hint } = explainDps(error)
  if (!hint) return title
  return `${title.replace(/[.\s]+$/, '')}. ${hint}`
}
