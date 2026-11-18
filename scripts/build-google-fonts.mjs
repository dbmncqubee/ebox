/**
 * Каталог шрифтів Google для вибору шрифту етикеток і чеків → src/lib/google-fonts.json.
 *
 * Запуск (каталог завантажують окремо, з fonts.google.com/metadata/fonts):
 *   node scripts/build-google-fonts.mjs <шлях до metadata.json>
 *
 * Беремо лише відкриті (isOpenSource) шрифти. Запис — [назва, тип, накреслення, кирилиця]:
 *   тип: s — без засічок, r — із засічками, d — декоративний, h — рукописний, m — моноширинний;
 *   накреслення: цифри товщин без курсиву («47» = 400 і 700); є лише курсив — з «i» попереду («i4»);
 *   кирилиця: 1 / 0. Порядок — за популярністю на Google Fonts.
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const source = process.argv[2]
if (!source) {
  console.error('Вкажіть шлях до metadata.json')
  process.exit(1)
}

const CATEGORY = { 'Sans Serif': 's', Serif: 'r', Display: 'd', Handwriting: 'h', Monospace: 'm' }
const { familyMetadataList } = JSON.parse(fs.readFileSync(source, 'utf8'))

const fonts = familyMetadataList
  .filter((f) => f.isOpenSource !== false && CATEGORY[f.category])
  .sort((a, b) => (a.popularity ?? 1e9) - (b.popularity ?? 1e9))
  .map((f) => {
    const keys = Object.keys(f.fonts ?? {})
    const digits = (italic) =>
      [...new Set(keys.filter((k) => k.endsWith('i') === italic).map((k) => Number.parseInt(k, 10) / 100))]
        .filter((n) => Number.isInteger(n) && n >= 1 && n <= 9)
        .sort((a, b) => a - b)
        .join('')
    const upright = digits(false)
    const weights = upright || `i${digits(true)}`
    return [f.family, CATEGORY[f.category], weights, f.subsets?.includes('cyrillic') ? 1 : 0]
  })
  .filter(([, , weights]) => weights && weights !== 'i')

const out = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src', 'lib', 'google-fonts.json')
fs.writeFileSync(out, JSON.stringify(fonts))
console.log(`${fonts.length} шрифтів, з кирилицею ${fonts.filter((f) => f[3]).length} → ${out}`)
