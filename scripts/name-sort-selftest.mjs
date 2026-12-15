// Швидке сортування за назвою (src/lib/name-sort.js) дає той самий порядок, що й Intl.Collator. node scripts/name-sort-selftest.mjs
import { sortByName } from '../src/lib/name-sort.js'

const collator = new Intl.Collator('uk')
const exact = (list) => [...list].sort((a, b) => collator.compare(a.name, b.name))
let seed = 7
const random = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648)
const pick = (list) => list[Math.floor(random() * list.length)]
const WORDS = ['Кава', 'кава', 'КАВА', 'Їжак', 'їжа', 'Ґудзик', 'гудзик', 'Є', 'ев’я', "м'ята", 'мʼята', 'Мʼята', 'Bosch', 'bosch', 'BOSCH', 'йогурт', 'и́', 'Café', 'cafe', '№5', '«Мрія»', '"Мрія"', '10', '2', '1,5л', '0.5 л', '-', '—', '(синій)', 'a/b', '', ' ', '  ', 'щ', 'ьо', 'эхо', 'ёлка', 'ы', '😀', '\u00a0', 'ß', 'ss', 'æ']
let failed = 0
const check = (title, list) => {
  const a = sortByName(list, collator)
  const b = exact(list)
  const bad = a.length !== b.length ? 0 : a.findIndex((x, i) => x !== b[i])
  if (bad >= 0) {
    failed++
    console.error(`✗ ${title}: місце ${bad} — «${a[bad]?.name}» замість «${b[bad]?.name}»`)
  } else console.log(`✓ ${title} (${list.length})`)
}
const names = (n, make) => Array.from({ length: n }, (_, i) => ({ id: i, name: make(i) }))
check('порожній', [])
check('короткий', names(50, () => pick(WORDS)))
for (let round = 0; round < 20; round++) check(`змішані назви ${round + 1}`, names(3000, () => Array.from({ length: 1 + Math.floor(random() * 4) }, () => pick(WORDS)).join(pick([' ', ' ', '-', '']))))
check('однакові назви — як були', names(1000, (i) => ['Хліб', 'хліб', 'Сіль'][i % 3]))
check('уже впорядковані', exact(names(5000, () => `${pick(WORDS)} ${Math.floor(random() * 999)}`)))
check('без назви', names(300, (i) => (i % 5 ? `Товар ${i}` : undefined)))
check('випадкові знаки', names(3000, () => String.fromCharCode(...Array.from({ length: 6 }, () => 32 + Math.floor(random() * 1250)))))

const big = names(20000, (i) => `${pick(['Кава мелена', 'Чай зелений', 'Мило дитяче', 'Фарба біла', 'Ключ Bosch'])} ${pick(['Lavazza', 'Львівська', 'Їжачок', 'Nova'])} ${Math.floor(random() * 900)} г арт. ${i}`)
const time = (run) => { let best = Infinity; for (let i = 0; i < 5; i++) { const t = performance.now(); run(); best = Math.min(best, performance.now() - t) } return Math.round(best) }
check('20 000 товарів', big)
console.log(`20 000 назв: Intl.Collator ${time(() => exact(big))} мс → ${time(() => sortByName(big, collator))} мс`)
if (failed) {
  console.error(`Помилок: ${failed}`)
  process.exit(1)
}
