import { createContext } from 'react'

/**
 * Функция «відкрити вікно налаштувань акаунта». Отдельный модуль без компонентов —
 * чтобы горячая перезагрузка (Vite Fast Refresh) не пересоздавала контекст.
 */
export const AccountSettingsContext = createContext(() => {
  console.warn('Вікно налаштувань недоступне: немає AccountSettingsProvider')
})
