// Адреси магазинів і господарських одиниць ДПС (src/lib/fop-core.js normalizeAddress): нова ГО сама прив’язується до магазину з тією
// самою адресою. Скорочення («м.», «вул.», «буд.») не важать, а різні вулиці чи будинки ніколи не збігаються: каса не на тій адресі — чеки
// з чужою адресою.
//   node scripts/address-match-selftest.mjs
import assert from 'node:assert/strict'

import { mergeFopSync, normalizeAddress } from '../src/lib/fop-core.js'

const same = (a, b) => assert.equal(normalizeAddress(a), normalizeAddress(b), `мають збігтися: «${a}» і «${b}»`)
const differ = (a, b) => assert.notEqual(normalizeAddress(a), normalizeAddress(b), `різні адреси: «${a}» і «${b}»`)

// як і раніше: регістр, лапки, крапки, коми, пробіли
same('м. Київ, вул. Центральна, 1', 'М.КИЇВ ВУЛ. ЦЕНТРАЛЬНА 1')
// скорочення
same('м. Київ, вул. Хрещатик, буд. 22', 'Київ, Хрещатик, 22')
same('Київ, вул. Хрещатик, 22', 'м.Київ, вул.Хрещатик, буд.22')
same('м. Дніпро, просп. Поля, буд. 5-А', 'Дніпро, пр. Поля, 5-а')

// різні вулиці з однаковою назвою
differ('м. Львів, вул. Шевченка, 5', 'м. Львів, просп. Шевченка, 5')
differ('м. Львів, Шевченка, 5', 'м. Львів, пр. Шевченка, 5')
differ('м. Львів, вул. Шевченка, 5', 'м. Львів, пров. Шевченка, 5')
// різні будинки, міста й села
differ('м. Київ, вул. Миру, буд. 5', 'м. Київ, вул. Миру, буд. 55')
differ('м. Київ, вул. Миру, 5', 'м. Суми, вул. Миру, 5')
differ('м. Вишневе, вул. Миру, 5', 'с. Вишневе, вул. Миру, 5')
// слова, що лише починаються чи закінчуються так само, — цілі
assert.equal(normalizeAddress('вул. Будівельників, 3'), 'будівельників 3')
assert.equal(normalizeAddress('м. Миргород, вул. Прорізна, 7м'), 'миргород прорізна 7м')
assert.equal(normalizeAddress('вул. Вулканна, 2'), 'вулканна 2')
assert.equal(normalizeAddress(undefined), '')

// нові ГО з ДПС: кожна — до свого магазину, і порядок магазинів не важить
const unit = (id, address) => ({ id, name: id, address, registrars: [{ id: `prro-${id}`, fiscalNumber: id, name: 'Каса' }] })
const stores = [
  { id: 'prospekt', address: 'Львів, просп. Шевченка, 5' },
  { id: 'vulytsia', address: 'Львів, вул. Шевченка, 5' },
  { id: 'bez-adresy', address: '' },
]
for (const list of [stores, [...stores].reverse()]) {
  const { units } = mergeFopSync(null, '3012345678', { units: [unit('1', 'м. Львів, вул. Шевченка, буд. 5'), unit('2', 'м. Львів, пр. Шевченка, буд. 5'), unit('3', 'м. Львів, пл. Ринок, буд. 1'), unit('4', '')], cashiers: [] }, list)
  assert.deepEqual(units.map((u) => u.storeId), ['vulytsia', 'prospekt', null, null])
}

console.log('OK  адреси магазинів і ДПС')
