/**
 * Локальний сервер EBox для розробки й перевірок: вбудований PostgreSQL (PGlite, у пам’яті —
 * після зупинки дані зникають) + server.js на http://localhost:8099. Сайт розробки (vite)
 * передає /api сюди. Запуск: node scripts/dev-api-local.mjs (базу на диску — PGLITE_DIR=папка; KEP_SECRET — свій, див. devKepSecret)
 */
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { PGLiteSocketServer } from '@electric-sql/pglite-socket'

const DB_PORT = 55433
// PGLITE_DIR — тримати базу в папці (переживає перезапуск); без нього — у пам’яті
const db = await PGlite.create(process.env.PGLITE_DIR || undefined)
const sockets = new PGLiteSocketServer({ db, port: DB_PORT, host: '127.0.0.1', maxConnections: 30 })
await sockets.start()
// сховище ключів КЕП (server/kep.js) потребує KEP_SECRET: без нього група й дохід ФОП з кабінету ДПС, підпис касою — недоступні.
// Локально — свій секрет: з PGLITE_DIR — у файлі поруч із базою (ключі розшифровуються й після перезапуску), без — на цей запуск
function devKepSecret() {
  if (process.env.KEP_SECRET) return process.env.KEP_SECRET
  if (!process.env.PGLITE_DIR) return randomBytes(32).toString('base64url')
  const file = `${process.env.PGLITE_DIR.replace(/\/+$/, '')}.kep-secret`
  if (!existsSync(file)) writeFileSync(file, randomBytes(32).toString('base64url'), { mode: 0o600 })
  return readFileSync(file, 'utf8').trim()
}
const server = spawn(process.execPath, ['server.js'], {
  env: { ...process.env, KEP_SECRET: devKepSecret(), PORT: '8099', DATABASE_URL: `postgres://postgres:postgres@127.0.0.1:${DB_PORT}/postgres` },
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
