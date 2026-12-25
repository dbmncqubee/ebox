/**
 * Переїзд на інший комп’ютер (2026-12-26). Запуск із папки проєкту:
 *   node perenos/vidnovyty.mjs                     — повернути пам’ять Claude й показати, чого бракує
 *   node perenos/vidnovyty.mjs E:\ebox-klyuchi     — ще й розкласти ключі з флешки
 * Файли, які вже є на цьому комп’ютері, НЕ перезаписуємо.
 */
import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.dirname(here)
const home = process.env.EBOX_HOME || homedir() // EBOX_HOME — лише для перевірки цього скрипта

const put = (from, to) => {
  if (existsSync(to)) return false
  mkdirSync(path.dirname(to), { recursive: true })
  copyFileSync(from, to)
  return true
}

// Claude тримає пам’ять у папці з назвою шляху проєкту: усе, крім латинських літер і цифр, — «-»
const memory = path.join(home, '.claude', 'projects', root.replace(/[^a-zA-Z0-9]/g, '-'), 'memory')
const notes = readdirSync(path.join(here, 'pamyat-claude'))
const added = notes.filter((f) => put(path.join(here, 'pamyat-claude', f), path.join(memory, f))).length
console.log(`Память Claude: добавлено ${added} из ${notes.length} → ${memory}`)

const KEYS = [
  ['desktop-sign-key.pem', path.join(home, '.ebox', 'desktop-sign-key.pem'), 'подпись сайта и программы — без него выложить нельзя'],
  ['railway_ebox', path.join(home, '.ssh', 'railway_ebox'), 'доступ к серверу (railway ssh)'],
  ['railway_ebox.pub', path.join(home, '.ssh', 'railway_ebox.pub'), 'пара к ключу сервера'],
  ['desktop-upload-token', path.join(root, '.claude', 'desktop-upload-token'), 'загрузка установщика Windows'],
  ['photo-admin-token', path.join(root, '.claude', 'photo-admin-token'), 'служебная загрузка фото'],
  ['test-account.json', path.join(root, '.claude', 'test-account.json'), 'тестовые входы'],
]
const from = process.argv[2]
console.log('\nКлючи:')
for (const [name, to, why] of KEYS) {
  if (from && existsSync(path.join(from, name))) put(path.join(from, name), to)
  console.log(`  ${existsSync(to) ? '✓' : '✗ НЕТ'} ${name} — ${why}`)
}

console.log('\nПрограммы:')
for (const [cmd, why] of [['git', 'код'], ['gh', 'вход в GitHub'], ['railway', 'выкладка: npm i -g @railway/cli, затем railway login']]) {
  const r = spawnSync(`${cmd} --version`, { shell: true, encoding: 'utf8' })
  console.log(`  ${r.status === 0 ? '✓' : '✗ НЕТ'} ${cmd} — ${why}`)
}
