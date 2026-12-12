// Чеки каси окремими записами → у зміни на пристрої (src/lib/shift-receipts.js): вкласти, оновити, не дублювати, чекати зміну,
// собівартість на спільному пристрої. node scripts/shift-receipts-selftest.mjs
import assert from 'node:assert/strict'

import { apartShift, attachReceipts, receiptForShift } from '../src/lib/shift-receipts.js'

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
const rec = (id, number, shiftId = 'sh-1', extra = {}) => ({ id, data: { id, number, type: 'sale', total: 10, lines: [{ name: 'Товар', cost: 5 }], shiftId, registrarId: 'k1', storeId: 's1', networkId: 'n1', ...extra } })

// поля місця — геть; noCost зі спільного пристрою — собівартість, відома тут, лишається
assert.deepEqual(receiptForShift(rec('a', 1).data, null, false), { id: 'a', number: 1, type: 'sale', total: 10, lines: [{ name: 'Товар', cost: 5 }] })
const hidden = { ...rec('a', 1).data, noCost: true, lines: [{ name: 'Товар' }] }
assert.deepEqual(receiptForShift(hidden, { lines: [{ name: 'Товар', cost: 5 }] }, true).lines, [{ name: 'Товар', cost: 5 }])
assert.deepEqual(receiptForShift(hidden, { lines: [{ name: 'Товар', cost: 5 }] }, false).lines, [{ name: 'Товар' }])
assert.equal('noCost' in receiptForShift(hidden, null, false), false)
assert.equal(apartShift({ receiptsApart: true }), true)
assert.equal(apartShift({ receipts: [] }), false)
console.log('✓ чек у зміні — без полів місця; собівартість на спільному пристрої лишається')

// відкрита зміна (за id каси) — чек вкладається в кінець по номеру, повтор не дублюється, той самий — нічого не міняє
const open = new Map([['k1', { id: 'sh-1', registrarId: 'k1', receiptsApart: true, receipts: [{ id: 'old', number: 1 }] }]])
const before = open.get('k1')
const pending = new Map([['b', rec('b', 3)], ['a', rec('a', 2)], ['x', rec('x', 9, 'sh-other')]])
assert.equal(attachReceipts(open, pending, new Set(), same), true)
assert.deepEqual(open.get('k1').receipts.map((r) => r.id), ['old', 'a', 'b'])
assert.notEqual(open.get('k1'), before) // нова зміна, стара не змінена на місці
assert.equal(before.receipts.length, 1)
assert.deepEqual([...pending.keys()], ['x']) // чужа зміна — чекає
const again = open.get('k1')
assert.equal(attachReceipts(open, new Map([['a', rec('a', 2)]]), new Set(), same), false)
assert.equal(open.get('k1'), again)
console.log('✓ нові чеки — у свою зміну по номеру; повтор — без дублів і без перезапису; чек іншої зміни чекає')

// оновлений чек (той самий id) — замінюється; видалений — геть
assert.equal(attachReceipts(open, new Map([['a', rec('a', 2, 'sh-1', { total: 12 })]]), new Set(), same), true)
assert.equal(open.get('k1').receipts.find((r) => r.id === 'a').total, 12)
assert.equal(attachReceipts(open, new Map([['b', { id: 'b', deleted: true, data: { shiftId: 'sh-1' } }]]), new Set(), same), true)
assert.deepEqual(open.get('k1').receipts.map((r) => r.id), ['old', 'a'])

// закрита зміна (історія — за id зміни)
const history = new Map([['sh-other', { id: 'sh-other', receiptsApart: true, receipts: [] }]])
assert.equal(attachReceipts(history, pending, new Set(), same), true)
assert.deepEqual(history.get('sh-other').receipts.map((r) => r.id), ['x'])
assert.equal(pending.size, 0)
console.log('✓ змінений чек — замінюється, видалений — геть; закрита зміна (історія) — за id зміни')

// 300 чеків у зміні + один новий — вкладається один, решта ті самі об’єкти
const big = new Map([['k1', { id: 'sh-1', receiptsApart: true, receipts: Array.from({ length: 300 }, (_, i) => ({ id: `r${i}`, number: i + 1 })) }]])
const first = big.get('k1').receipts[0]
attachReceipts(big, new Map([['r300', rec('r300', 301)]]), new Set(), same)
assert.equal(big.get('k1').receipts.length, 301)
assert.equal(big.get('k1').receipts[0], first)
console.log('✓ зміна з 300 чеками + один новий — додано один, решта чеків — ті самі об’єкти')
console.log('ГОТОВО: чеки окремими записами вкладаються в зміни на пристрої')
