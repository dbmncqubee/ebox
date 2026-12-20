/**
 * Перевірка перед КОЖНОЮ викладкою (рішення власника 2026-11-19): `npm run release:web` спершу запускає
 * цю перевірку, і якщо хоч одна перевірка не пройшла — викладка НЕ починається.
 *   node scripts/release-check.mjs           — усе
 *   node scripts/release-check.mjs --quick   — без довгих (журнал і працівники чекають кеш по 30 с)
 * Усе локально: вбудований PostgreSQL у пам’яті й тестова ДПС; Railway, справжня база й ДПС не зачіпаються.
 */
import { spawn } from 'node:child_process'

const quick = process.argv.includes('--quick')
const npx = process.platform === 'win32' ? 'npx.cmd' : 'npx'

const STEPS = [
  { name: 'Збірка інтерфейсу', cmd: npx, args: ['vite', 'build', '--logLevel', 'error'] },
  { name: 'Імена, яких ніхто не оголосив (забутий імпорт)', script: 'scripts/undefined-names-selftest.mjs' },
  { name: 'Фіскальні документи (контрольні числа, XML)', script: 'scripts/fiscal-selftest.mjs' },
  { name: 'Помилки ДПС людською мовою: що сталося й що робити', script: 'scripts/dps-errors-selftest.mjs' },
  { name: 'Робочий час: мережа, точки, працівники', script: 'scripts/work-hours-selftest.mjs' },
  { name: 'Ролі в точках і свої правила', script: 'scripts/roles-selftest.mjs' },
  { name: 'Адреси магазинів і ДПС: скорочення, різні вулиці', script: 'scripts/address-match-selftest.mjs' },
  { name: 'Каса: робочі столи й продавець', script: 'scripts/carts-selftest.mjs' },
  { name: 'Каса: чек у фоні', script: 'scripts/receipt-jobs-selftest.mjs' },
  { name: 'Чеки окремими записами: вкласти в зміни на пристрої', script: 'scripts/shift-receipts-selftest.mjs' },
  { name: 'Товари за назвою: швидке сортування — той самий порядок', script: 'scripts/name-sort-selftest.mjs' },
  { name: 'Дані на пристрої: швидкий запуск, обриви, дві вкладки, стара версія', script: 'scripts/device-packs-selftest.mjs' },
  { name: 'Товари з Excel інших програм (Checkbox, Prom, Poster, Horoshop, 1С)', script: 'scripts/products-import-selftest.mjs' },
  { name: 'Товар з варіантами: вікно, спільні поля, Excel, список', script: 'scripts/variants-selftest.mjs' },
  { name: 'Каса на сервері: зміна, чеки онлайн і офлайн, Z-звіт', script: 'scripts/server-fiscal-selftest.mjs' },
  { name: 'Каса через сервер: відкрити → продати → повернути → закрити', script: 'scripts/server-cash-selftest.mjs' },
  { name: 'Організації: кілька ключів, каси кожної', script: 'scripts/server-fops-selftest.mjs' },
  { name: 'Синхронізація між пристроями', script: 'scripts/sync-selftest-local.mjs' },
  { name: 'Зміни всередині поля: застарілий пристрій не затирає чужих', script: 'scripts/record-paths-selftest.mjs' },
  { name: 'Захист: права учасників на сервері', script: 'scripts/access-selftest-local.mjs' },
  { name: 'Облік: інвентаризація, скасування переміщення, без мінуса', script: 'scripts/sync-selftest-stock-local.mjs' },
  { name: 'Облік: двоє правлять один чорновик — рядки не губляться', script: 'scripts/stock-draft-merge-selftest.mjs' },
  { name: 'Живі оновлення: канал, квиток, імена, обрив LISTEN', script: 'scripts/live-selftest-local.mjs' },
  { name: 'Робоче місце: магазин, зміна, запит доступу', script: 'scripts/workplace-selftest-local.mjs' },
  { name: 'Сповіщення про роботу: о 20:00 напередодні, вихідні одним повідомленням, зміни графіка одразу', script: 'scripts/shift-notices-selftest-local.mjs' },
  { name: 'Підміна: хто вільний, згода колеги, підтвердження власника', script: 'scripts/shift-swaps-selftest-local.mjs' },
  { name: 'Електронний чек', script: 'scripts/ereceipt-selftest-local.mjs' },
  { name: 'Живі цифри на головній', script: 'scripts/public-stats-selftest-local.mjs' },
  { name: 'Фото товарів', script: 'scripts/photos-selftest-local.mjs' },
  { name: 'Захист: вхід, квиток, звіти про помилки, заголовки', script: 'scripts/security-selftest-local.mjs' },
  { name: 'Пошта: коди, відновлення пароля, зміна пошти, запрошення', script: 'scripts/email-selftest-local.mjs' },
  { name: 'Термінал каси з телефона', script: 'scripts/terminal-selftest-local.mjs' },
  { name: 'Журнал дій', script: 'scripts/journal-selftest-local.mjs', long: true },
  { name: 'Працівники й робочий час', script: 'scripts/staff-selftest-local.mjs', long: true },
]

function run(step) {
  return new Promise((resolve) => {
    const cmd = step.script ? process.execPath : step.cmd
    const args = step.script ? [step.script] : step.args
    const child = step.script ? spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] }) : spawn([cmd, ...args].join(' '), { stdio: ['ignore', 'pipe', 'pipe'], shell: true })
    let output = ''
    child.stdout.on('data', (d) => (output += d))
    child.stderr.on('data', (d) => (output += d))
    const timer = setTimeout(() => {
      output += '\n(перевищено 6 хв — зупинено)'
      child.kill()
    }, 6 * 60 * 1000)
    child.on('close', (code) => {
      clearTimeout(timer)
      resolve({ ok: code === 0, output })
    })
  })
}

const started = Date.now()
const steps = STEPS.filter((s) => !(quick && s.long))
let failed = null
for (const [i, step] of steps.entries()) {
  const t = Date.now()
  process.stdout.write(`[${i + 1}/${steps.length}] ${step.name}… `)
  const { ok, output } = await run(step)
  console.log(`${ok ? '✓' : '✗'} ${((Date.now() - t) / 1000).toFixed(1)} с`)
  if (!ok) {
    failed = step
    // лише рядки з помилками (і хвіст), щоб одразу було видно, що зламалось
    const lines = output.split('\n')
    const bad = lines.filter((l) => /FAIL|Error|error|✗/.test(l)).slice(0, 30)
    console.log((bad.length ? bad : lines.slice(-30)).join('\n'))
    break
  }
}
const total = ((Date.now() - started) / 1000).toFixed(0)
if (failed) {
  console.log(`\n✗ Викладку зупинено: не пройшла перевірка «${failed.name}» (${total} с). Виправте й запустіть знову.`)
  process.exit(1)
}
console.log(`\n✓ Усі перевірки пройшли (${total} с) — можна викладати.`)
