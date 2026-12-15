/**
 * Перевірка сервера синхронізації на ЦЬОМУ комп’ютері: вбудований PostgreSQL (PGlite, у пам’яті) →
 * той самий сценарій scripts/sync-selftest.mjs. Railway і справжня база не зачіпаються.
 * Запуск: node scripts/sync-selftest-local.mjs
 */
import { spawn } from 'node:child_process'
import { PGlite } from '@electric-sql/pglite'
import { PGLiteSocketServer } from '@electric-sql/pglite-socket'

const PORT = 55432
const db = await PGlite.create() // у пам’яті — після перевірки зникає
const server = new PGLiteSocketServer({ db, port: PORT, host: '127.0.0.1', maxConnections: 30 })
await server.start()

const url = `postgres://postgres:postgres@127.0.0.1:${PORT}/postgres`
const code = await new Promise((resolve) => {
  const child = spawn(process.execPath, ['scripts/sync-selftest.mjs'], {
    env: { ...process.env, SYNC_PAGE: '2000', DATABASE_URL: url, SELFTEST_DB_URL: url },
    stdio: 'inherit',
  })
  child.on('exit', resolve)
})
await server.stop()
await db.close()
process.exit(code ?? 1)
