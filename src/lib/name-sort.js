/**
 * Сортування за назвою, як [...list].sort((a, b) => collator.compare(a.name, b.name)), але в рази швидше на тисячах назв
 * (старт каси: 20 000 товарів — ~300 000 порівнянь Intl.Collator, понад 100 мс, на слабкому ПК — пів секунди).
 *
 * Як: порядок окремих літер (їх у назвах — сотня) беремо в самого Collator, назву перетворюємо на рядок із номерів літер і
 * сортуємо звичайним порівнянням рядків — порядок уже майже точний (без регістру й наголосів). Потім один прохід вставками зі
 * справжнім Collator виправляє решту, тож результат завжди ТОЙ САМИЙ, однакові назви — у початковому порядку. Наближення не
 * підійшло (забагато виправлень) — звичайне сортування. Без залежностей — перевірка в Node (scripts/name-sort-selftest.mjs).
 */
const SMALL = 200

export function sortByName(list, collator) {
  const plain = () => [...list].sort((a, b) => collator.compare(a.name, b.name))
  if (list.length < SMALL) return plain()
  const names = new Array(list.length)
  const ranks = new Uint16Array(65536) // код літери → її номер у порядку Collator
  const letters = []
  for (let i = 0; i < list.length; i++) {
    const name = (names[i] = String(list[i].name))
    for (let j = 0; j < name.length; j++) {
      const code = name.charCodeAt(j)
      if (ranks[code]) continue
      ranks[code] = 1
      letters.push(code)
    }
  }
  // ієрогліфи тощо: літер забагато — без наближення
  if (letters.length > 2000) return plain()
  const base = new Intl.Collator(collator.resolvedOptions().locale, { sensitivity: 'base' })
  const order = letters.map((code) => [code, String.fromCharCode(code)]).sort((a, b) => base.compare(a[1], b[1]))
  let rank = 1
  order.forEach(([code, letter], i) => {
    if (i && base.compare(order[i - 1][1], letter) !== 0) rank++
    ranks[code] = rank
  })
  // ключ: номери літер, далі 0 і місце в списку (дві «цифри» по 32768) — однакові лишаються як були, а масив рядків
  // сортується без функції порівняння
  const codes = []
  const keys = names.map((name, i) => {
    codes.length = name.length + 3
    for (let j = 0; j < name.length; j++) codes[j] = ranks[name.charCodeAt(j)]
    codes[name.length] = 0
    codes[name.length + 1] = i >> 15
    codes[name.length + 2] = i & 32767
    return String.fromCharCode.apply(null, codes)
  })
  keys.sort()
  const items = keys.map((key) => {
    const at = (key.charCodeAt(key.length - 2) << 15) | key.charCodeAt(key.length - 1)
    return { value: list[at], name: names[at], at }
  })

  // точний порядок: Collator, а за однакових — як було в списку
  const after = (a, b) => (collator.compare(a.name, b.name) || a.at - b.at) > 0
  let budget = items.length * 4
  for (let i = 1; i < items.length; i++) {
    const item = items[i]
    let j = i - 1
    while (j >= 0 && after(items[j], item)) {
      if (--budget < 0) return plain()
      items[j + 1] = items[j]
      j--
    }
    items[j + 1] = item
  }
  return items.map((x) => x.value)
}
