/**
 * ЛИШЕ ДЛЯ РОЗРОБКИ: імітація API EBox + магазин на http://localhost:8788 (улюблені — data/store.json).
 * Справжнє API: EBOX_API_KEY=ebx_… node server.js
 */
import { spawn } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const run = (file, env) => spawn(process.execPath, [file], { cwd: root, stdio: 'inherit', env: { ...process.env, ...env } })
const mock = run('dev/mock-ebox.mjs', {})
const shop = run('server.js', {
  PORT: process.env.PORT || '8788',
  EBOX_API_URL: 'http://localhost:8790/api/v1',
  EBOX_API_KEY: 'ebx_local_mock',
  DATABASE_URL: '',
  SHOP_DEV: '1',
})
const stop = () => (mock.kill(), shop.kill(), process.exit(0))
process.on('SIGINT', stop)
process.on('SIGTERM', stop)
