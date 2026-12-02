// Робочий час (src/lib/work-hours.js): графік точок (мережа → магазин чи склад) і графік працівника (свій → загальний → точок).
//   node scripts/work-hours-selftest.mjs
import assert from 'node:assert/strict'

import { isOpenAny, pointHoursOf, staffSchedules } from '../src/lib/work-hours.js'

const week = (from, to) => ({ days: Array.from({ length: 7 }, () => ({ from, to })) })
const network = {
  hours: week('09:00', '18:00'),
  stores: [{ id: 'a' }, { id: 'b', hours: week('20:00', '23:00') }, { id: 'c', hours: 'any' }],
  warehouses: [{ id: 'w' }],
}
const MON = 0
const at = (list, hhmm) => isOpenAny(list, MON, Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3)))

assert.equal(pointHoursOf(network, network.stores[0]).kind, 'network')
assert.equal(pointHoursOf(network, network.stores[1]).kind, 'own')
assert.deepEqual(pointHoursOf(network, network.stores[2]), { kind: 'any', days: null })
assert.equal(pointHoursOf({}, { id: 'x' }).days, null, 'немає графіка мережі — цілодобово')

// працівник «Магазину А» — за графіком мережі (09–18, ± 30 хв)
assert.ok(at(staffSchedules(network, 'u', ['a']), '12:00'))
assert.ok(!at(staffSchedules(network, 'u', ['a']), '21:00'))
// «Магазин Б» — свій графік 20–23
assert.ok(at(staffSchedules(network, 'u', ['b']), '21:00'))
assert.ok(!at(staffSchedules(network, 'u', ['b']), '12:00'))
// у двох точках — досить, щоб працювала хоч одна
assert.ok(at(staffSchedules(network, 'u', ['a', 'b']), '12:00') && at(staffSchedules(network, 'u', ['a', 'b']), '21:00'))
// цілодобовий магазин — будь-коли
assert.ok(at(staffSchedules(network, 'u', ['c']), '03:00'))
// окремий загальний графік працівників — замість графіків точок
const staff = { ...network, staffHours: week('06:00', '08:00') }
assert.ok(at(staffSchedules(staff, 'u', ['b']), '07:00') && !at(staffSchedules(staff, 'u', ['b']), '21:00'))
// свій графік людини й «без обмежень» — понад усе
assert.ok(at(staffSchedules({ ...staff, staffAccess: { u: { hours: week('13:00', '14:00') } } }, 'u', ['a']), '13:30'))
assert.ok(at(staffSchedules({ ...staff, staffAccess: { u: { hours: 'any' } } }, 'u', ['a']), '03:00'))
// без графіків узагалі — без обмежень (як було)
assert.ok(at(staffSchedules({ stores: [{ id: 'a' }], warehouses: [] }, 'u', ['a']), '03:00'))
console.log('✓ робочий час: мережа → точка (свій / цілодобово), працівник (свій → загальний → точок)')
