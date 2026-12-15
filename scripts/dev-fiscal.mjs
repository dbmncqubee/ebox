// Розробка каси з тестовим сервером ДПС: node scripts/dev-fiscal.mjs [порт vite, 5175]
// Запускає scripts/fake-dps.mjs (порт 8765) і vite; у тестову ДПС ходить сервер EBox — scripts/dev-api-cash.mjs (порт 8099).
await import('./fake-dps.mjs')
const { createServer } = await import('vite')
const port = Number(process.argv[2]) || 5175
const server = await createServer({ server: { port, strictPort: true } })
await server.listen()
server.printUrls()
