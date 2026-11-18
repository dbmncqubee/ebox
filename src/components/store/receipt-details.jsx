export const dateFormat = new Intl.DateTimeFormat('uk', { dateStyle: 'short' })
export const timeFormat = new Intl.DateTimeFormat('uk', { timeStyle: 'short' })

/** Сума позиції чека за quantity одиниць — зі знижкою на касі (її частка за кількістю, як у lib/shifts lineDiscountShare). */
export const lineSum = (line, quantity = line.quantity) => {
  const discount = Number(line.discount) > 0 && line.quantity > 0 ? Math.round(((line.discount * quantity) / line.quantity) * 100) / 100 : 0
  return Math.round((line.price * quantity - discount) * 100) / 100
}
