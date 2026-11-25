import { createContext } from 'react'

/**
 * Функція «відкрити вікно створення магазину / складу»: openCreate('stores' | 'warehouses', networkId).
 * Окремий модуль без компонентів — щоб гаряче перезавантаження (Vite Fast Refresh) не пересоздавало
 * контекст. Значення за замовчуванням нічого не ламає, якщо провайдера немає.
 */
export const CreatePlaceContext = createContext(() => {
  console.warn('Вікно створення магазину недоступне: немає CreatePlaceProvider')
})
