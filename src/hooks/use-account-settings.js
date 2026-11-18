import { useContext } from 'react'
import { AccountSettingsContext } from '@/lib/account-settings-context'

/** Функция, открывающая окно «Налаштування» (профиль, безопасность). */
export function useAccountSettings() {
  return useContext(AccountSettingsContext)
}
