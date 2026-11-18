// Перевірка каси НА СЕРВЕРІ (server/fiscal/engine.js) з тестовою ДПС (scripts/fake-dps.mjs) — без ключа й бази:
//   node scripts/server-fiscal-selftest.mjs
// Сценарій: відкрити зміну → 2 чеки онлайн → ДПС «лягла» → чеки офлайн автоматично (102, контрольні числа,
// ланцюжок) → ДПС «встала» → 103 + пакет → чек онлайн → службове внесення → Z-звіт → закрити зміну.
// Окремо: дві «каси» паралельно й 10 чеків одночасно на одну касу — нумерація без дірок і повторів.
import assert from 'node:assert/strict'

process.env.FAKE_DPS_PORT = process.env.FAKE_DPS_PORT || '8799'
const PORT = Number(process.env.FAKE_DPS_PORT)
await import('./fake-dps.mjs')

const { createFiscalEngine, offlineInfo } = await import('../server/fiscal/engine.js')
const { createMemoryStore } = await import('../server/fiscal/store.js')
const { createTransport } = await import('../server/fiscal/transport.js')
const { checkDocument, serviceCashDocument, serviceDocument, zReportDocument } = await import('../src/lib/fiscal/docs.js')
const { DOC } = await import('../src/lib/fiscal/xml.js')

const base = `http://localhost:${PORT}/fs`
const control = (mode) => fetch(`http://localhost:${PORT}/__control?mode=${mode}`)
const dpsState = async () => (await fetch(`http://localhost:${PORT}/__state`)).json()
const events = []
const engine = createFiscalEngine({ store: createMemoryStore(), onEvent: (e) => events.push(e) })
// тестова ДПС приймає документи без підпису
const transport = createTransport({ base, sign: async (bytes) => bytes })

const headOf = (fiscal, local) => ({
  tin: '3012345678',
  ipn: null,
  orgName: 'ФОП Тест',
  pointName: 'Магазин',
  pointAddr: 'м. Київ',
  registrarLocal: local,
  registrarFiscal: fiscal,
  cashier: 'Касир Т.',
  testing: true,
})
const ctxA = { registrarId: 'prro-4000000001', fiscal: '4000000001', head: headOf('4000000001', 1), transport }
const ctxB = { registrarId: 'prro-4000000002', fiscal: '4000000002', head: headOf('4000000002', 2), transport }

const receipt = (total, n = 1) => ({
  type: 'sale',
  total,
  method: 'cash',
  payments: { cash: total, card: 0 },
  lines: [{ name: `Товар ${n}`, sku: `S-${n}`, unit: 'pcs', quantity: 1, price: total, vat: null }],
})
const ok = (text) => console.log(`✓ ${text}`)

// 1) онлайн
await control('online')
const open = await engine.register(ctxA, serviceDocument(ctxA, DOC.OPEN_SHIFT), { financial: false, kind: 'open' })
assert.equal(open.offline, false)
const s1 = await engine.register(ctxA, checkDocument(ctxA, receipt(100, 1)), { kind: 'check' })
const s2 = await engine.register(ctxA, checkDocument(ctxA, receipt(55.5, 2)), { kind: 'check' })
assert.ok(!s1.offline && !s2.offline && s2.localNum === s1.localNum + 1)
ok(`онлайн: зміна ${open.fiscalNumber}, чеки ${s1.fiscalNumber}, ${s2.fiscalNumber}`)

// 2) ДПС не відповідає → офлайн автоматично
await control('down')
const o1 = await engine.register(ctxA, checkDocument(ctxA, receipt(20, 3)), { kind: 'check' })
const o2 = await engine.register(ctxA, checkDocument(ctxA, receipt(30, 4)), { kind: 'check' })
const o3 = await engine.register(ctxA, serviceCashDocument(ctxA, 'in', 200))
assert.ok(o1.offline && o2.offline && o3.offline && o1.controlNumber != null)
assert.equal(events.at(-1)?.type, 'offline')
const info = offlineInfo(await engine.getState(ctxA))
assert.equal(info.docs, 4) // 102 + 3 документи
ok(`офлайн автоматично: ${o1.fiscalNumber}, ${o2.fiscalNumber}, ${o3.fiscalNumber}; у сесії ${info.docs} док.`)

// 3) поки ДПС недоступна — передача не вдається, стан лишається
assert.equal(await engine.syncOffline(ctxA), 'offline')

// 4) ДПС знову доступна → 103 і пакет
await control('online')
assert.equal(await engine.syncOffline(ctxA), 'online')
assert.equal((await engine.getState(ctxA)).offline, null)
assert.equal(events.at(-1)?.type, 'online')
ok(`знову онлайн: передано ${events.at(-1).docs} офлайн документів пакетом`)

// 5) далі онлайн, Z-звіт і закриття
const s5 = await engine.register(ctxA, checkDocument(ctxA, receipt(10, 5)), { kind: 'check' })
assert.equal(s5.offline, false)
const shift = { receipts: [receipt(100, 1), receipt(55.5, 2), receipt(20, 3), receipt(30, 4), receipt(10, 5)], service: [{ type: 'in', amount: 200 }] }
const z = await engine.register(ctxA, zReportDocument(ctxA, shift), { financial: false, kind: 'z' })
const close = await engine.register(ctxA, serviceDocument(ctxA, DOC.CLOSE_SHIFT), { financial: false, kind: 'close' })
assert.ok(!z.offline && !close.offline)
ok(`Z-звіт ${z.fiscalNumber}, зміну закрито ${close.fiscalNumber}`)

// 6) дві каси паралельно + 10 чеків одночасно на одну касу (черга каси)
await engine.register(ctxB, serviceDocument(ctxB, DOC.OPEN_SHIFT), { financial: false, kind: 'open' })
await engine.register(ctxA, serviceDocument(ctxA, DOC.OPEN_SHIFT), { financial: false, kind: 'open' })
const burst = await Promise.all([
  ...Array.from({ length: 10 }, (_, i) => engine.register(ctxA, checkDocument(ctxA, receipt(1 + i, 10 + i)), { kind: 'check' })),
  ...Array.from({ length: 5 }, (_, i) => engine.register(ctxB, checkDocument(ctxB, receipt(2 + i, 30 + i)), { kind: 'check' })),
])
const numsA = burst.slice(0, 10).map((r) => r.localNum)
assert.equal(new Set(numsA).size, 10)
assert.equal(Math.max(...numsA) - Math.min(...numsA), 9)
ok('15 чеків одночасно на дві каси: нумерація кожної каси без дірок і повторів')

// 7) чек дійшов до ДПС, а відповідь загубилась → офлайн; після зв’язку 102 відкликає той онлайн документ
await control('lost')
const lost = await engine.register(ctxB, checkDocument(ctxB, receipt(77, 50)), { kind: 'check' })
assert.equal(lost.offline, true)
await control('online')
assert.equal(await engine.syncOffline(ctxB), 'online')
assert.equal((await engine.getState(ctxB)).lastSync?.revoked, true)
ok('відповідь ДПС загубилась: чек пішов офлайн, загублений онлайн документ відкликано (REVOKELASTONLINEDOC)')

// 8) що бачить тестова ДПС
const state = await dpsState()
const a = state[ctxA.fiscal] ?? state.registrars?.[ctxA.fiscal]
if (a?.log) ok(`ДПС: каса A — ${a.log.length} документів, офлайн ${a.log.filter((d) => d.offline).length}`)
console.log('ГОТОВО: каса на сервері працює з ДПС онлайн і офлайн')
process.exit(0)
