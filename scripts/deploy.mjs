/**
 * Викладка сайту й сервера на ebox.org.ua («выкладывай»):
 *   1) збираємо інтерфейс тут (npm run build) і підписуємо web-manifest ключем з ~/.ebox (scripts/sign-key.cjs);
 *   2) railway up — dist/ їде готовим, Railway його не перезбирає (railpack.json, scripts/railway-build-check.cjs);
 *   3) чекаємо, поки на сайті з’явиться саме цей інтерфейс, і звіряємо підпис — так, як це зробить програма для Windows.
 * Запуск: node scripts/deploy.mjs        (перед тим — node scripts/release-check.mjs --quick; після — git push origin master)
 */
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const { webSigned } = require('../electron/update-sign.cjs')
const SITE = 'https://ebox.org.ua'
const RAILWAY = ['railway', 'up', '-p', 'da32ff3f-574f-4e47-b42b-59106b4302b8', '-e', 'production', '-s', 'ebox', '-c']

const run = (cmd, args) => {
  const r = spawnSync(cmd, args, { cwd: root, stdio: 'inherit', shell: process.platform === 'win32' })
  if (r.status !== 0) {
    console.error(`\n✗ ${cmd} ${args.join(' ')} — не вдалося`)
    process.exit(1)
  }
}

run('npm', ['run', 'build'])
const local = JSON.parse(readFileSync(path.join(root, 'dist', 'web-manifest.json'), 'utf8'))
if (!webSigned(local)) {
  console.error('\n✗ Інтерфейс не підписано (немає ключа ~/.ebox/desktop-sign-key.pem?) — не викладаємо: програми для Windows його не візьмуть')
  process.exit(1)
}

run('npx', RAILWAY)

// новий сервер стартує не миттєво — чекаємо до 5 хв, поки віддасть саме цей інтерфейс
const deadline = Date.now() + 5 * 60 * 1000
let remote = null
while (Date.now() < deadline) {
  try {
    const res = await fetch(`${SITE}/desktop/web.json`, { cache: 'no-store' })
    if (res.ok) remote = await res.json()
  } catch {
    // сервер перезапускається
  }
  if (remote?.id === local.id) break
  await new Promise((r) => setTimeout(r, 5000))
}
if (remote?.id !== local.id) {
  console.error(`\n✗ На сайті інтерфейс ${remote?.id ?? '—'}, а викладали ${local.id} — перевірте журнал Railway`)
  process.exit(1)
}
if (!webSigned(remote) || remote.builtAt !== local.builtAt) {
  console.error('\n✗ На сайті інтерфейс без підпису чи з іншим підписом — програми для Windows його не візьмуть')
  process.exit(1)
}
const health = await fetch(`${SITE}/api/health`, { cache: 'no-store' }).then((r) => r.status, () => 0)
if (health !== 200) {
  console.error(`\n✗ /api/health відповів ${health}`)
  process.exit(1)
}
console.log(`\n✓ На сайті інтерфейс ${local.id}, підпис збігся, сервер працює`)
