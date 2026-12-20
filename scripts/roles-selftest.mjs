/**
 * Роль у точці + свої правила (власник 2026-12-20: «вариант Б … роль не обязательная», «почти каждое [действие] включать и отключать»):
 * роль зберігається, «своє» лишається, коли роль змінили; старі записи отримують нові окремі правила з того, що могли й так;
 * довірений не дає більше, ніж має сам.
 */
import assert from 'node:assert/strict'
import { grantedRules, normalizeRules, presetRules, rolesOf } from '../src/lib/rules.js'

let n = 0
const ok = (text) => console.log(`  ✓ ${++n}. ${text}`)
const net = { stores: [{ id: 's1' }], warehouses: [{ id: 'w1' }], roles: {} }
const seller = presetRules(rolesOf(net).find((r) => r.key === 'seller'), 'stores')
const at = (raw, network = net, id = 's1') => normalizeRules(raw, network).locations[id]

// старий запис продавця (до окремих правил) — роль «Продавець», нічого не зникло
const old = at({ v: 2, locations: { s1: { productsView: true, labelsPrint: true, sell: true, cartRemove: true, refund: true, customersView: true, customersCreate: true, bonusSpend: true, reportsOwn: true, reprint: true } } })
assert.equal(old.role, 'seller')
for (const key of ['cashInOut', 'xReport', 'deferCarts', 'refundAll']) assert.equal(old[key], true, key)
ok('старий запис продавця → роль «Продавець», внесення, X-звіт, відкладені й чужі повернення лишились')

const keeper = at({ v: 2, locations: { w1: { productsView: true, purchasePrice: true, productsAdd: true, productsEdit: true, labelsPrint: true, stockView: true, receipt: true, writeoff: true, invoice: true, inventory: true, stockPost: true, transferSend: true, transferReceive: true, transferRequest: true } } }, net, 'w1')
assert.equal(keeper.role, 'keeper')
assert.equal(keeper.priceChange, true)
assert.equal(keeper.supplierReturn, true)
ok('старий запис комірника → роль «Комірник», ціни й повернення постачальнику лишились')

// новий запис (r: 3) — окремі правила не додаються самі
assert.deepEqual(at({ v: 2, r: 3, locations: { s1: { role: null, sell: true } } }), { sell: true, role: null })
ok('без ролі — лише те, що ввімкнено (продаж без внесення й X-звіту)')

// роль + своє
const mine = at({ v: 2, r: 3, locations: { s1: { role: 'seller', own: { discount: true, refund: false } } } })
assert.equal(mine.discount, true)
assert.equal(mine.refund, undefined)
assert.deepEqual(mine.own, { discount: true, refund: false })
ok('роль «Продавець» + своє: знижка є, повернень немає')

// роль змінили — у людини змінилось, крім свого
const changed = { ...net, roles: { seller: { label: 'Продавець', rules: [...Object.keys(seller), 'priceEdit'], r: 3 } } }
const after = at({ v: 2, r: 3, locations: { s1: { role: 'seller', own: { refund: false } } } }, changed)
assert.equal(after.priceEdit, true)
assert.equal(after.refund, undefined)
ok('роль змінили — нове правило в людини є, її «своє» (без повернень) лишилось')

// роль видалили — лишається збережене
assert.deepEqual(at({ v: 2, r: 3, locations: { s1: { role: 'gone', sell: true, refund: true } } }), { sell: true, refund: true })
ok('роль видалили — лишаються правила, що були')

// довірений не дає того, чого не має
const trusted = normalizeRules({ v: 2, r: 3, network: { members: true }, locations: { s1: { role: null, sell: true, discount: true } } }, net)
const given = grantedRules({ before: normalizeRules({ v: 2, r: 3, locations: {} }, net), after: normalizeRules({ v: 2, r: 3, locations: { s1: { role: 'seller' } } }, net), mine: trusted })
assert.deepEqual(given.locations.s1, { sell: true, role: null })
ok('довірений просить роль, якої сам не має повністю, — лише те, що має сам, без ролі')

// старі збережені ролі мережі отримують нові окремі правила
assert.ok(rolesOf({ ...net, roles: { seller: { label: 'Продавець', rules: ['sell', 'refund'] } } }).find((r) => r.key === 'seller').rules.includes('refundAll'))
ok('збережена до 2026-12-20 роль — з новими окремими правилами')

console.log(`Ролі й свої правила: ${n} перевірок — усе гаразд`)
