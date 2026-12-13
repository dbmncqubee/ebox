// Перевірка каси НА СЕРВЕРІ (server/fiscal/engine.js) з тестовою ДПС (scripts/fake-dps.mjs) — без ключа й бази:
//   node scripts/server-fiscal-selftest.mjs
// Сценарій: відкрити зміну → 2 чеки онлайн → ДПС «лягла» → чеки офлайн автоматично (102, контрольні числа,
// ланцюжок) → ДПС «встала» → 103 + пакет → чек онлайн → службове внесення → Z-звіт → закрити зміну.
// Окремо: дві «каси» паралельно й 10 чеків одночасно на одну касу — нумерація без дірок і повторів;
// перезапуск сервера — офлайн документи передає фонова перевірка, помилка → повтор із паузою, відмова ДПС → чекаємо людину.
import assert from 'node:assert/strict'

process.env.FAKE_DPS_PORT = process.env.FAKE_DPS_PORT || '8799'
const PORT = Number(process.env.FAKE_DPS_PORT)
await import('./fake-dps.mjs')

const { createFiscalEngine, offlineInfo } = await import('../server/fiscal/engine.js')
const { createMemoryStore } = await import('../server/fiscal/store.js')
const { createTransport } = await import('../server/fiscal/transport.js')
const { checkDocument, serviceCashDocument, serviceDocument, zReportDocument } = await import('../src/lib/fiscal/docs.js')
const { DOC } = await import('../src/lib/fiscal/xml.js')
const { FiscalError } = await import('../src/lib/fiscal/errors.js')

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

// 8) перезапуск сервера (кожна викладка): у пам’яті кас немає — офлайн документи передає фонова перевірка сама,
//    без жодної дії на касі; помилка першої спроби не вимикає передачу — повтор пізніше
const shared = createMemoryStore()
const ctxC = { registrarId: 'prro-4000000003', fiscal: '4000000003', head: headOf('4000000003', 3), transport }
const before = createFiscalEngine({ store: shared })
await control('online')
await before.register(ctxC, serviceDocument(ctxC, DOC.OPEN_SHIFT), { financial: false, kind: 'open' })
await control('down')
await before.register(ctxC, checkDocument(ctxC, receipt(15, 60)), { kind: 'check' })
await before.register(ctxC, checkDocument(ctxC, receipt(25, 61)), { kind: 'check' })
assert.ok((await before.getState(ctxC)).offline)
await control('online')

let failNext = true
const flaky = {
  ...transport,
  async sendOfflinePackage(docs) {
    if (failNext) {
      failNext = false
      throw new FiscalError('Незрозуміла відповідь ДПС', { code: 'BAD_RESPONSE' })
    }
    return transport.sendOfflinePackage(docs)
  },
}
const resolved = []
// «новий процес»: те саме сховище, ctx — лише через resolveContext (як server/cash.js після старту)
const after = createFiscalEngine({
  store: shared,
  resolveContext: async (id) => (resolved.push(id), id === ctxC.registrarId ? { ...ctxC, transport: flaky } : null),
})
assert.equal(after.known.size, 0)
assert.deepEqual((await after.pendingRegistrars()).map((r) => r.registrarId), [ctxC.registrarId])
const t0 = Date.now()
assert.equal(await after.tick(t0), 1)
let stC = await after.getState(ctxC)
assert.ok(stC.offline?.error && !stC.offline.fatal && stC.offline.attempts === 1, 'перша спроба — помилка, не остаточна')
assert.ok(Date.parse(stC.offline.retryAt) - t0 >= 59_000, 'повтор — не раніше ніж за 1 хв')
assert.match(offlineInfo(stC).problem, /Спробуємо ще раз о \d\d:\d\d/)
assert.equal(await after.tick(t0 + 10_000), 0) // ще рано — не пробуємо
assert.equal((await after.getState(ctxC)).offline.attempts, 1)
assert.equal(await after.tick(Date.parse(stC.offline.retryAt) + 1), 1)
stC = await after.getState(ctxC)
assert.equal(stC.offline, null, 'після повтору документи передано')
assert.equal(stC.lastSync?.docs, 4) // 102 + 2 чеки + 103
assert.deepEqual(resolved, [ctxC.registrarId, ctxC.registrarId])
ok('перезапуск сервера: офлайн документи передано фоном без дії на касі; помилка 1-ї спроби → повтор через 1 хв успішний')

// 9) ДПС відмовила в пакеті (документ невірний) — самі не повторюємо, людині зрозумілий текст; дія людини — передає
const ctxD = { registrarId: 'prro-4000000004', fiscal: '4000000004', head: headOf('4000000004', 4), transport }
await before.register(ctxD, serviceDocument(ctxD, DOC.OPEN_SHIFT), { financial: false, kind: 'open' })
await control('down')
await before.register(ctxD, checkDocument(ctxD, receipt(40, 70)), { kind: 'check' })
await control('online')
const rejecting = {
  ...transport,
  sendOfflinePackage: async () => {
    throw new FiscalError('Документ не відповідає схемі', { code: 'REJECTED', dpsCode: 9 })
  },
}
const afterD = createFiscalEngine({ store: shared, resolveContext: async (id) => (id === ctxD.registrarId ? { ...ctxD, transport: rejecting } : null) })
const t1 = Date.now()
await afterD.tick(t1)
let stD = await afterD.getState(ctxD)
assert.ok(stD.offline?.fatal && stD.offline.retryAt == null)
assert.match(offlineInfo(stD).problem, /потрібна ваша дія/)
assert.equal(await afterD.tick(t1 + 3_600_000), 0) // і за годину — не пробуємо самі
assert.equal((await afterD.getState(ctxD)).offline.attempts, 1)
assert.equal(await afterD.syncOffline(ctxD), 'online') // дія людини (чек / закриття зміни) з робочим ключем
stD = await afterD.getState(ctxD)
assert.equal(stD.offline, null)
ok('ДПС відмовила в пакеті: фоном більше не надсилаємо, текст для людини; наступна дія на касі — передано')

// 9b) пакет із 103 не пройшов (аудит 2026-12-13) — нові чеки не дописуються ПІСЛЯ 103 у вже завершену сесію:
//   точно не дійшов (502 до ДПС) — 103 прибираємо, чек іде в ту саму сесію, потім новий 103 і пакет, який ДПС приймає;
//   міг дійти (обрив без відповіді) — чек не проводимо, доки ДПС не відповість; ДПС каже «103 немає» — пакет ще раз → онлайн
const failingPackage = (error) => ({ ...transport, sendOfflinePackage: async () => { throw error } })
const offlineSession = async (ctx) => {
  const e = createFiscalEngine({ store: createMemoryStore() })
  await e.register(ctx, serviceDocument(ctx, DOC.OPEN_SHIFT), { financial: false, kind: 'open' })
  await control('down')
  await e.register(ctx, checkDocument(ctx, receipt(30, 80)), { kind: 'check' })
  await control('online')
  return e
}
const ctxE = { registrarId: 'prro-4000000005', fiscal: '4000000005', head: headOf('4000000005', 5), transport }
const engE = await offlineSession(ctxE)
const lostE = { ...ctxE, transport: failingPackage(new FiscalError('Шлюз', { code: 'UNREACHABLE', status: 502, sent: false })) }
assert.equal(await engE.syncOffline(lostE), 'offline')
let stE = await engE.getState(ctxE)
assert.ok(stE.offline.closed && stE.offline.n === 3 && !stE.offline.endMaybeSent, '103 створено, пакет точно не дійшов')
const afterEnd = await engE.register(lostE, checkDocument(ctxE, receipt(31, 81)), { kind: 'check' })
stE = await engE.getState(ctxE)
assert.ok(afterEnd.offline && afterEnd.fiscalNumber.startsWith(`${stE.offline.sessionId}.3.`), 'чек — 3-м у сесії, на місці прибраного 103')
assert.ok(!stE.offline.closed && stE.offline.n === 3)
assert.equal(await engE.syncOffline(ctxE), 'online') // тестова ДПС перевіряє номери в сесії, ланцюжок гешів і контрольні числа
assert.equal((await engE.getState(ctxE)).lastSync.docs, 4) // 102 + 2 чеки + 103
ok('пакет із 103 точно не дійшов: 103 прибрано, наступний чек — у ту саму сесію, ДПС прийняла пакет')

const ctxF = { registrarId: 'prro-4000000006', fiscal: '4000000006', head: headOf('4000000006', 6), transport }
const engF = await offlineSession(ctxF)
const hangF = { ...ctxF, transport: failingPackage(new FiscalError('Фіскальний сервер ДПС не відповідає', { code: 'UNREACHABLE', sent: true })) }
assert.equal(await engF.syncOffline(hangF), 'offline')
assert.ok((await engF.getState(ctxF)).offline.endMaybeSent, 'пакет із 103 міг дійти')
await assert.rejects(engF.register(hangF, checkDocument(ctxF, receipt(32, 82)), { kind: 'check' }), (e) => e.code === 'OFFLINE_CLOSING')
assert.equal((await engF.getState(ctxF)).offline.n, 3, 'у сесію після 103 нічого не дописано')
assert.equal(await engF.syncOffline(ctxF), 'online')
const backF = await engF.register(ctxF, checkDocument(ctxF, receipt(32, 82)), { kind: 'check' })
assert.equal(backF.offline, false)
ok('пакет із 103 без відповіді: чек не дописується в завершену сесію; ДПС відповіла — пакет ще раз, далі онлайн')

// 9c) сервер ДПС зареєстрував чек і впав — 500 без «Код помилки» (аудит 2026-12-13): це не відмова, а «невідомо, чи дійшов» —
//    чек іде офлайн, а після зв’язку 102 відкликає той онлайн документ (раніше — «відмова»: повтор давав другий чек у ДПС)
const ctxG = { registrarId: 'prro-4000000007', fiscal: '4000000007', head: headOf('4000000007', 7), transport }
const engG = createFiscalEngine({ store: createMemoryStore() })
await engG.register(ctxG, serviceDocument(ctxG, DOC.OPEN_SHIFT), { financial: false, kind: 'open' })
await control('crash')
const crashed = await engG.register(ctxG, checkDocument(ctxG, receipt(44, 90)), { kind: 'check' })
assert.equal(crashed.offline, true)
await control('online')
assert.equal(await engG.syncOffline(ctxG), 'online')
assert.equal((await engG.getState(ctxG)).lastSync?.revoked, true)
ok('ДПС відповіла 500 після реєстрації: чек пішов офлайн, той онлайн документ відкликано — другого чека в ДПС немає')

// 9d) сервер перезапустився між записом офлайн документа й станом каси (аудит 2026-12-13): наступний документ не затирає
//    записаний — стан дочитується зі сховища, ДПС приймає пакет з усіма чеками
const ctxH = { registrarId: 'prro-4000000008', fiscal: '4000000008', head: headOf('4000000008', 8), transport }
const storeH = createMemoryStore()
const engH = createFiscalEngine({ store: storeH })
await engH.register(ctxH, serviceDocument(ctxH, DOC.OPEN_SHIFT), { financial: false, kind: 'open' })
await control('down')
await engH.register(ctxH, checkDocument(ctxH, receipt(10, 91)), { kind: 'check' })
const beforeH = structuredClone(await storeH.loadState(ctxH.registrarId))
const written = await engH.register(ctxH, checkDocument(ctxH, receipt(11, 92)), { kind: 'check' })
// «перезапуск»: документ у сховищі є, а стан — як до нього (saveState не встиг)
await storeH.saveState(ctxH.registrarId, ctxH.fiscal, beforeH)
const engH2 = createFiscalEngine({ store: storeH })
const next = await engH2.register(ctxH, checkDocument(ctxH, receipt(12, 93)), { kind: 'check' })
const sessionH = (await engH2.getState(ctxH)).offline.sessionId
assert.ok(written.fiscalNumber.startsWith(`${sessionH}.3.`) && next.fiscalNumber.startsWith(`${sessionH}.4.`), `${written.fiscalNumber} → ${next.fiscalNumber}`)
await control('online')
assert.equal(await engH2.syncOffline(ctxH), 'online')
assert.equal((await engH2.getState(ctxH)).lastSync.docs, 5) // 102 + 3 чеки + 103
ok('перезапуск між документом і станом каси: наступний чек не затер записаний, ДПС прийняла всі')

// 10) що бачить тестова ДПС
const state = await dpsState()
const a = state[ctxA.fiscal] ?? state.registrars?.[ctxA.fiscal]
if (a?.log) ok(`ДПС: каса A — ${a.log.length} документів, офлайн ${a.log.filter((d) => d.offline).length}`)
console.log('ГОТОВО: каса на сервері працює з ДПС онлайн і офлайн')
process.exit(0)
