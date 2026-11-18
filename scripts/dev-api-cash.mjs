// Локальний сервер EBox для перевірки КАСИ НА СЕРВЕРІ в браузері: як dev-api-local.mjs (PGlite у пам'яті, порт 8099),
// але каса на сервері ходить у тестову ДПС (scripts/fake-dps.mjs на 8765 — її запускає dev-fiscal.mjs) без підпису.
// Запуск: node scripts/dev-api-cash.mjs (разом із node scripts/dev-fiscal.mjs 5175)
process.env.DPS_FS_BASE = process.env.DPS_FS_BASE || 'http://localhost:8765/fs'
process.env.FISCAL_UNSIGNED_FOR_TEST = '1'
process.env.KEP_SECRET = process.env.KEP_SECRET || 'local-dev-only'
await import('./dev-api-local.mjs')
