// Розробка ПРРО з тестовим сервером ДПС: node scripts/dev-fiscal.mjs [порт vite, 5175]
// Запускає scripts/fake-dps.mjs (порт 8765) і vite, де /dps-fs веде на нього.
process.env.DPS_TARGET = 'http://localhost:8765'
await import('./fake-dps.mjs')
const { createServer } = await import('vite')
const port = Number(process.argv[2]) || 5175
const server = await createServer({ server: { port, strictPort: true } })
await server.listen()
server.printUrls()
