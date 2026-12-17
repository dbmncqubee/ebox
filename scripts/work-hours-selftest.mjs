// Робочий час (src/lib/work-hours.js): графік точок (мережа → магазин чи склад) і графік працівника (свій у точці → графік точки).
//   node scripts/work-hours-selftest.mjs
import assert from 'node:assert/strict'

import { cycleStart, plansWithShift, replaceShifts, sameShift, shiftsOf, worksShift, endAway, exceptAway, putAway, addDays, clockIn, dayMinutes, hasDatesAround, hasOwnSchedule, isOpenAny, isOpenOn, nextPlan, nextShiftStart, planOn, pointHoursOf, putPlan, staffDayOf, staffSchedules, weekdayOfKey } from '../src/lib/work-hours.js'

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
// старий загальний графік працівників (network.staffHours) більше не діє — за графіком точки (рішення власника 2026-12-04)
const staff = { ...network, staffHours: week('06:00', '08:00') }
assert.ok(at(staffSchedules(staff, 'u', ['b']), '21:00') && !at(staffSchedules(staff, 'u', ['b']), '07:00'))
// свій графік людини в точці — замість графіка цієї точки; в інших точках — як у них
const own = { ...network, staffAccess: { u: { hoursAt: { a: week('13:00', '14:00') } } } }
assert.ok(at(staffSchedules(own, 'u', ['a']), '13:30') && !at(staffSchedules(own, 'u', ['a']), '11:00'))
assert.ok(at(staffSchedules(own, 'u', ['a', 'b']), '21:00'), 'у «Б» — як у «Б»')
// старі записи: один свій графік на всі точки і 'any' — діють, доки не збережуть заново
assert.ok(at(staffSchedules({ ...network, staffAccess: { u: { hours: week('13:00', '14:00') } } }, 'u', ['a', 'b']), '13:30'))
assert.ok(!at(staffSchedules({ ...network, staffAccess: { u: { hours: week('13:00', '14:00') } } }, 'u', ['a', 'b']), '21:00'))
assert.ok(at(staffSchedules({ ...network, staffAccess: { u: { hours: 'any' } } }, 'u', ['a']), '03:00'))
// без графіків узагалі — без обмежень (як було)
assert.ok(at(staffSchedules({ stores: [{ id: 'a' }], warehouses: [] }, 'u', ['a']), '03:00'))
console.log('✓ робочий час: мережа → точка (свій / цілодобово), працівник (свій у точці → графік точки)')

// графік за датами (власник 2026-12-13): вихідний, відпустка, день у двох магазинах; без запису — звичайний тиждень
assert.equal(weekdayOfKey('2026-12-13'), 6, '13 грудня 2026 — неділя')
assert.equal(weekdayOfKey('2026-12-14'), 0)
assert.equal(addDays('2026-12-31', 1), '2027-01-01')
assert.equal(addDays('2026-03-01', -1), '2026-02-28')
assert.match(clockIn('Europe/Kyiv').date, /^\d{4}-\d{2}-\d{2}$/)
const SUN = '2026-12-13'
const dated = {
  ...network,
  staffAccess: {
    u: {
      dates: {
        [SUN]: { shifts: [{ at: 'b', from: '12:30', to: '20:00' }, { at: 'a', from: '08:00', to: '12:00' }] },
        '2026-12-14': { off: 'vacation' },
        '2026-12-15': { off: 'nonsense' },
      },
    },
  },
}
const now = (date, hhmm) => ({ date, minutes: Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3)) })
const sun = staffDayOf(dated, 'u', ['a', 'b'], SUN)
assert.equal(sun.kind, 'work')
assert.deepEqual(sun.shifts.map((s) => s.at), ['a', 'b'], 'зміни — за часом')
assert.ok(isOpenOn(dated, 'u', ['a', 'b'], 'a', now(SUN, '10:00')), 'зранку — у А')
assert.ok(!isOpenOn(dated, 'u', ['a', 'b'], 'b', now(SUN, '10:00')), 'зранку в Б — ні')
assert.ok(isOpenOn(dated, 'u', ['a', 'b'], 'b', now(SUN, '15:00')) && !isOpenOn(dated, 'u', ['a', 'b'], 'a', now(SUN, '15:00')), 'після обіду — у Б')
assert.equal(staffDayOf(dated, 'u', ['a'], '2026-12-14').kind, 'vacation')
assert.ok(!isOpenOn(dated, 'u', ['a'], 'a', now('2026-12-14', '12:00')), 'у відпустці — ні')
assert.ok(!isOpenOn(dated, 'u', ['c'], 'c', now('2026-12-14', '03:00')), 'відпустка — і в цілодобовому')
// зіпсований запис — як звичайний тиждень
assert.equal(staffDayOf(dated, 'u', ['a'], '2026-12-15').dated, false)
assert.ok(isOpenOn(dated, 'u', ['a'], 'a', now('2026-12-15', '12:00')))
// без записів — так само, як за тижнем
const plain = staffDayOf(network, 'u', ['a', 'c'], '2026-12-16')
assert.deepEqual(plain.shifts.map((s) => [s.at, s.from, s.to, Boolean(s.allDay)]), [['c', '00:00', '00:00', true], ['a', '09:00', '18:00', false]])
assert.ok(isOpenOn(network, 'u', ['c'], 'c', now('2026-12-16', '03:00')))
assert.ok(!hasDatesAround(network, 'u', SUN) && hasDatesAround(dated, 'u', '2026-12-12'))
// нічна зміна вчора — до ранку
const night = { ...network, staffAccess: { u: { dates: { [SUN]: { shifts: [{ at: 'a', from: '22:00', to: '06:00' }] } } } } }
assert.ok(isOpenOn(night, 'u', ['a'], 'a', now('2026-12-14', '05:00')))
assert.equal(nextShiftStart(dated, 'u', ['a', 'b'], now(SUN, '13:00')), 'у вівторок з 09:00', 'пн — відпустка')
assert.equal(nextShiftStart(dated, 'u', ['a'], now('2026-12-14', '12:00')), 'завтра з 09:00')
// «Тимчасово не працює» — поверх графіка: тиждень і дати лишаються, після періоду діють знову
const paused = (away, dates) => ({ ...network, staffAccess: { u: { away, dates } } })
const pause = putAway([], { from: '2026-12-16', to: null })
assert.equal(staffDayOf(paused(pause), 'u', ['a'], '2026-12-15').kind, 'work')
assert.deepEqual(staffDayOf(paused(pause), 'u', ['a'], '2027-06-01'), { kind: 'away', shifts: [], dated: true, until: null })
assert.ok(hasDatesAround(paused(pause), 'u', '2026-12-15') && !hasDatesAround(paused(pause), 'u', '2026-12-14'))
assert.ok(!isOpenOn(paused(pause), 'u', ['c'], 'c', now('2026-12-17', '12:00')), 'і в цілодобовому — ні')
assert.equal(nextShiftStart(paused(pause), 'u', ['a'], now('2026-12-16', '12:00')), null)
assert.deepEqual(endAway(pause, '2026-12-21'), [{ from: '2026-12-16', to: '2026-12-20' }], 'знову працює з 21-го')
assert.deepEqual(endAway(pause, '2026-12-16'), [], 'повернули того самого дня — періоду немає')
const short = putAway(pause, { from: '2026-12-18', to: '2026-12-19' })
assert.deepEqual(short, [{ from: '2026-12-16', to: '2026-12-19' }], 'новий кінець — замість старого, впритул — один період')
assert.deepEqual(putAway(short, { from: '2026-12-20', to: null }), [{ from: '2026-12-16', to: null }], 'подовжили — один період')
assert.deepEqual(endAway(putAway(short, { from: '2026-12-20', to: null }), '2026-12-18'), [{ from: '2026-12-16', to: '2026-12-17' }], 'повернувся 18-го — і 20-го працює')
assert.deepEqual(putAway(pause, { from: '2026-12-20', to: null, instead: '2026-12-16' }), [{ from: '2026-12-20', to: null }], 'змінили початок — раніші дні знову робочі')
assert.equal(putAway(short, { from: '2027-01-11', to: null }).length, 2, 'окремі періоди — обидва')
assert.equal(putAway(short, { from: '2027-01-11', to: null }, '2026-12-25').length, 1, 'давно минулі — забуто')
const ownDay = { '2026-12-17': { shifts: [{ at: 'a', from: '10:00', to: '14:00' }] } }
assert.equal(staffDayOf(paused(pause, ownDay), 'u', ['a'], '2026-12-17').kind, 'away', 'запис на дату — чекає')
assert.equal(staffDayOf(paused(exceptAway(pause, ['2026-12-17']), ownDay), 'u', ['a'], '2026-12-17').shifts[0].from, '10:00', 'день, заданий окремо, діє')
assert.equal(staffDayOf(paused('зіпсовано'), 'u', ['a'], '2026-12-16').kind, 'work')
console.log('✓ «Тимчасово не працює»: без дати й з датою, повернення, окремі дні')
// власник — лише там і тоді, де задав собі сам (2026-12-17)
const boss = { stores: [{ id: 'a' }, { id: 'b' }], hours: { days: Array(7).fill({ from: '09:00', to: '21:00' }) }, ownerId: 'boss' }
assert.equal(staffDayOf(boss, 'boss', [], '2026-12-16').kind, 'off')
assert.equal(hasOwnSchedule(boss, 'boss'), false)
assert.equal(staffDayOf(boss, 'u', ['a'], '2026-12-16').kind, 'work', 'працівник — як у точки')
const busy = { ...boss, staffAccess: { boss: { hoursAt: { b: { days: [null, null, { from: '10:00', to: '14:00' }, null, null, null, null] } } } } }
assert.deepEqual(staffDayOf(busy, 'boss', [], '2026-12-16').shifts, [{ at: 'b', from: '10:00', to: '14:00' }])
assert.equal(staffDayOf(busy, 'boss', [], '2026-12-17').kind, 'off')
assert.equal(hasOwnSchedule(busy, 'boss'), true)
console.log('✓ графік власника — лише заданий ним самим')
// постійний графік (2/2, 5/2, «до дати») — без кінця, поки не змінять (власник 2026-12-17)
const dayAt = (from, to) => [{ at: 'a', from, to }]
const day12 = dayAt('09:00', '21:00')
const turns = putPlan(undefined, { from: '2026-12-17', to: null, tpl: '2/2', days: [day12, day12, [], []] })
const plan = (plans, more = {}) => ({ ...network, staffAccess: { u: { plans, ...more } } })
const kinds = (net, from, n) => Array.from({ length: n }, (_, i) => (staffDayOf(net, 'u', ['a'], addDays(from, i)).kind === 'work' ? 1 : 0)).join('')
assert.equal(kinds(plan(turns), '2026-12-17', 9), '110011001')
assert.equal(kinds(plan(turns), addDays('2026-12-17', 400), 8), '11001100', 'через рік — та сама черга')
assert.equal(staffDayOf(plan(turns), 'u', ['a'], '2026-12-17').planned, true)
assert.equal(planOn(plan(turns), 'u', '2026-12-16'), null, 'до початку — як було')
assert.ok(hasOwnSchedule(plan(turns), 'u') && hasDatesAround(plan(turns), 'u', '2030-01-01'))
assert.ok(isOpenOn(plan(turns), 'u', ['a'], 'a', now('2026-12-18', '20:00')) && !isOpenOn(plan(turns), 'u', ['a'], 'a', now('2026-12-19', '12:00')), 'вихідний за графіком — зачинено')
assert.equal(staffDayOf(plan(turns, { dates: { '2026-12-18': { off: 'vacation' } } }), 'u', ['a'], '2026-12-18').kind, 'vacation', 'запис на дату — сильніший')
// 28-го за 2/2 — вихідний (17, 18, 21, 22, 25, 26, 29, 30 — робочі)
const newYear = putPlan(turns, { from: '2026-12-27', to: '2026-12-28', tpl: '7/0', days: Array(7).fill(dayAt('10:00', '15:00')) })
assert.equal(kinds(plan(newYear), '2026-12-25', 8), '11111100', 'до дати — поверх, далі знову 2/2')
const later = putPlan(newYear, { from: '2026-12-28', to: null, tpl: '1/1', days: [day12, []] })
assert.deepEqual(later.map((p) => [p.from, p.to]), [['2026-12-17', '2026-12-27'], ['2026-12-27', '2026-12-27'], ['2026-12-28', null]], 'новий без кінця — попередні лише до нього')
assert.equal(nextPlan(plan(later), 'u', '2026-12-26').from, '2026-12-27')
assert.equal(putPlan(later, { from: '2027-06-01', to: null, days: [day12] }, '2027-03-01').length, 2, 'давно минулі — забуто')
assert.ok(!staffDayOf(plan([{ from: '2026-12-17', to: null, days: 'зіпсовано' }]), 'u', ['a'], '2026-12-17').planned)
console.log('✓ постійний графік: 2/2 без кінця, до дати поверх, зміна графіка')
// шаблони змін (2026-12-17): нові години — з завтра, черга днів та сама
const first = { at: 'a', from: '09:00', to: '21:00' }
const retime = (list) => list.map((s) => (sameShift(s, first) ? { ...s, to: '20:00' } : s))
const manned = { plans: turns, dates: { '2026-12-19': { shifts: day12 }, '2026-12-23': { shifts: day12 }, '2026-12-24': { off: 'sick' } } }
assert.ok(worksShift(manned, first, '2026-12-22') && !worksShift(manned, { ...first, to: '20:00' }, '2026-12-22') && !worksShift({}, first, '2026-12-22'))
for (const start of ['2026-12-18', '2026-12-19', '2026-12-20', '2026-12-21', '2026-12-22']) {
  const moved = replaceShifts(manned, start, retime)
  assert.equal(kinds(plan(moved.plans), '2026-12-17', 12), kinds(plan(turns), '2026-12-17', 12), 'черга днів не зсунулась')
  const ends = (key) => staffDayOf(plan(moved.plans), 'u', ['a'], key).shifts[0]?.to
  assert.equal(ends('2026-12-17'), '21:00', 'до того дня — як було')
  assert.equal(ends('2026-12-25'), '20:00')
  assert.equal(moved.dates['2026-12-23'].shifts[0].to, '20:00')
  assert.equal(moved.dates['2026-12-19'].shifts[0].to, start <= '2026-12-19' ? '20:00' : '21:00')
  assert.equal(moved.dates['2026-12-24'].off, 'sick')
  // найближчий перший робочий: 17, 21, 25…
  const now2 = planOn(plan(moved.plans), 'u', '2026-12-23')
  assert.deepEqual(['2026-12-23', '2026-12-25', '2026-12-26'].map((k) => cycleStart(now2, k)), [2, 0, 3])
}
assert.deepEqual(replaceShifts(manned, '2026-12-20', (x) => x).plans, turns, 'без змін — той самий план')
assert.equal(replaceShifts(manned, '2026-12-18', retime, { dates: false }).dates['2026-12-23'].shifts[0].to, '21:00')
assert.deepEqual(shiftsOf({ stores: [{ id: 'a' }, { id: 'b' }], shifts: [{ id: 3, name: 'В', ...first, at: 'b' }, { id: 2, name: 'Д', at: 'a', from: '15:00', to: '21:00' }, { id: 1, name: 'П', at: 'a', from: '09:00', to: '15:00' }, { id: 4, name: 'Ні', ...first, at: 'z' }, null] }).map((s) => s.id), [1, 2, 3])
// поставити людину в зміну: робочі дні ті самі, години — нові; без графіка — тиждень за годинами точки
const late = { id: 2, name: 'Друга', at: 'a', from: '15:00', to: '21:00' }
const placed = plansWithShift(plan(turns), 'u', ['a'], late, '2026-12-19')
assert.equal(kinds(plan(placed), '2026-12-17', 12), kinds(plan(turns), '2026-12-17', 12))
assert.deepEqual([staffDayOf(plan(placed), 'u', ['a'], '2026-12-18').shifts[0].from, staffDayOf(plan(placed), 'u', ['a'], '2026-12-21').shifts[0].from], ['09:00', '15:00'])
const shop = { stores: [{ id: 'a' }], hours: { days: [0, 1, 2, 3, 4, 5, 6].map((i) => (i === 6 ? null : { from: '09:00', to: '21:00' })) } }
assert.equal(kinds({ ...shop, staffAccess: { u: { plans: plansWithShift(shop, 'u', ['a'], late, '2026-12-19') } } }, '2026-12-21', 7), '1111110', 'неділя — зачинено')
console.log('✓ шаблони змін: нові години з потрібного дня, черга днів та сама')
const h = (from, to) => ({ from, to })
assert.equal(dayMinutes([h('09:00', '18:30'), h('09:00', '18:30')]), 570, 'той самий час у двох магазинах — один раз')
assert.equal(dayMinutes([h('09:00', '13:00'), h('12:00', '15:00'), h('16:00', '18:00')]), 480, 'перетин — один раз, перерва — ні')
assert.equal(dayMinutes([h('20:00', '02:00'), h('22:00', '23:00')]), 360, 'нічна зміна')
assert.equal(dayMinutes([{ allDay: true }]), 0, 'цілодобово — без годин')
console.log('✓ графік за датами: вихідний, відпустка, два магазини за день, нічна зміна')
