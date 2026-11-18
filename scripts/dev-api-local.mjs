/**
 * Локальний сервер EBox для розробки й перевірок: вбудований PostgreSQL (PGlite, у пам’яті —
 * після зупинки дані зникають) + server.js на http://localhost:8099. Сайт розробки (vite)
 * передає /api сюди. Запуск: node scripts/dev-api-local.mjs
 */
import { spawn } from 'node:child_process'
import { PGlite } from '@electric-sql/pglite'
import { PGLiteSocketServer } from '@electric-sql/pglite-socket'

const DB_PORT = 55433
// PGLITE_DIR — тримати базу в папці (переживає перезапуск); без нього — у пам’яті
const db = await PGlite.create(process.env.PGLITE_DIR || undefined)
const sockets = new PGLiteSocketServer({ db, port: DB_PORT, host: '127.0.0.1', maxConnections: 30 })
await sockets.start()
const server = spawn(process.execPath, ['server.js'], {
  env: { ...process.env, PORT: '8099', DATABASE_URL: `postgres://postgres:postgres@127.0.0.1:${DB_PORT}/postgres` },
  stdio: 'inherit',
})
const stop = async () => {
  server.kill()
  await sockets.stop()
  await db.close()
  process.exit(0)
}
process.on('SIGINT', stop)
process.on('SIGTERM', stop)
server.on('exit', stop)
