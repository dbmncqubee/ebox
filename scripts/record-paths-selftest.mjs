// Шляхи змін усередині поля (src/lib/record-paths.js; аудит 2026-12-13): застарілий пристрій надсилає лише те, що змінив.
//   node scripts/record-paths-selftest.mjs
import assert from 'node:assert/strict'

import { applyPaths, diffPaths, joinPaths, validPaths } from '../src/lib/record-paths.js'

const ok = (t) => console.log(`✓ ${t}`)
const clone = (v) => JSON.parse(JSON.stringify(v))
/** Пристрій змінив old → next; на сервері тим часом server → що вийде. */
const through = (old, next, server) => {
  const fields = [...new Set([...Object.keys(old), ...Object.keys(next)])].filter((k) => JSON.stringify(old[k]) !== JSON.stringify(next[k]))
  const paths = diffPaths(old, next, fields)
  assert.ok(validPaths(paths, fields), JSON.stringify(paths))
  const before = clone(server)
  const result = applyPaths(server, next, paths)
  assert.deepEqual(server, before, 'запис сервера не змінюється на місці')
  return result
}

const old = {
  name: 'А',
  staffAccess: { u1: { paused: true }, u2: { allowUntil: 'a' } },
  stores: [{ id: 's1', name: 'Один' }, { id: 's2', name: 'Два' }],
  prro: { units: [{ id: 'g1', storeId: null, registrars: [{ id: 'r1', mode: 'off' }] }] },
}

// без чужих змін — рівно запис пристрою
const next = { ...clone(old), staffAccess: { u1: { paused: true, allowUntil: 'b' } }, stores: [{ id: 's2', name: 'Два' }, { id: 's3', name: 'Три' }], links: [{ storeId: 's3' }] }
delete next.name
assert.deepEqual(through(old, next, clone(old)), next)
ok('без чужих змін — рівно те, що на пристрої (додано, змінено, прибрано)')

const server = clone(old)
server.staffAccess.u3 = { allowUntil: 'новий' }
server.staffAccess.u2 = { allowUntil: 'a', hours: 1 }
server.stores.push({ id: 's9', name: 'Чужий' })
server.stores[0].name = 'Перейменований'
server.prro.units[0].registrars.push({ id: 'r2', mode: 'test' })
const mine = clone(old)
mine.staffAccess.u1 = { paused: true, allowUntil: 'b' }
mine.stores[1].name = 'Мій'
mine.prro.units[0].storeId = 's1'
assert.deepEqual(through(old, mine, server), {
  name: 'А',
  staffAccess: { u1: { paused: true, allowUntil: 'b' }, u2: { allowUntil: 'a', hours: 1 }, u3: { allowUntil: 'новий' } },
  stores: [{ id: 's1', name: 'Перейменований' }, { id: 's2', name: 'Мій' }, { id: 's9', name: 'Чужий' }],
  prro: { units: [{ id: 'g1', storeId: 's1', registrars: [{ id: 'r1', mode: 'off' }, { id: 'r2', mode: 'test' }] }] },
})
ok('чужі зміни в тих самих полях лишаються, свої — записано')

// елемент, який тим часом прибрали, зміна в ньому не воскрешає; прибране тут — прибирається, навіть коли там його змінили
assert.deepEqual(through({ stores: old.stores }, { stores: [{ id: 's1', name: 'Х' }, old.stores[1]] }, { stores: [old.stores[1]] }), { stores: [old.stores[1]] })
assert.deepEqual(through({ stores: old.stores }, { stores: [old.stores[1]] }, server).stores.map((s) => s.id), ['s2', 's9'])
// переставили місцями — список цілком; списку на сервері немає — з’являється
assert.deepEqual(diffPaths({ stores: old.stores }, { stores: [...old.stores].reverse() }, ['stores']), [['stores']])
assert.deepEqual(applyPaths({}, { stores: [{ id: 's1' }] }, [['stores', '#s1']]), { stores: [{ id: 's1' }] })
ok('прибрані, переставлені й нові елементи списку')

assert.deepEqual(joinPaths([['a', 'b', 'c']], [['a', 'b'], ['d']]), [['a', 'b'], ['d']])
assert.deepEqual(joinPaths([['a', 'b']], [['a', 'b', 'c'], ['a', 'x']]), [['a', 'b'], ['a', 'x']])
assert.equal(joinPaths(undefined, [['a']]), undefined)
assert.equal(validPaths([['staffAccess', '__proto__']], ['staffAccess']), false)
assert.equal(validPaths([['other']], ['staffAccess']), false)
assert.equal(validPaths([['a', 'b', 'c', 'd', 'e']], ['a']), false)
ok('дві зміни в черзі — разом; чужі, службові й задовгі шляхи — відхилено')
