/** Ініціали для кружка: «Яковенко Микита» → «ЯМ». */
export function initials(name) {
  // лапки й дужки — не ініціали («ТОВ «Колосок»» → «ТК»); апостроф лишається («Мар’яна»)
  const words = name.replace(/[«»"„“”()]/g, '').trim().split(/\s+/).filter(Boolean)
  return (words.slice(0, 2).map((w) => Array.from(w)[0]).join('') || '?').toLocaleUpperCase('uk')
}

function firstLetter(value) {
  const [letter = ''] = Array.from(value ?? '')
  return letter.toLocaleUpperCase('uk')
}

/** «Шевченко Т. Г.» — прізвище та ініціали. */
export function formatShortName(user) {
  if (!user) return ''
  const initials = [user.firstName, user.middleName]
    .filter(Boolean)
    .map((part) => `${firstLetter(part)}.`)
    .join(' ')
  return [user.lastName, initials].filter(Boolean).join(' ')
}

/** Перша літера імені — для аватарки без фото. */
export function getAvatarLetter(user) {
  return firstLetter(user?.firstName) || firstLetter(user?.lastName) || '?'
}
