import { useCallback } from 'react'
import { useNavigate } from 'react-router-dom'

import { AccountSettingsContext } from '@/lib/account-settings-context'
import { appSettingsPath } from '@/lib/routes'

/**
 * «Налаштування» програми — СТОРІНКА (pages/settings-page.jsx, scope app): обліковий запис і цей пристрій разом.
 * useAccountSettings()('kep') веде на «Налаштування → Ключ КЕП», ('about') — на «Налаштування → Про програму».
 */
export function AccountSettingsProvider({ children }) {
  const navigate = useNavigate()
  const open = useCallback(
    (value) => {
      const tab = typeof value === 'string' ? value : undefined
      navigate(appSettingsPath(tab))
    },
    [navigate]
  )
  return <AccountSettingsContext.Provider value={open}>{children}</AccountSettingsContext.Provider>
}
