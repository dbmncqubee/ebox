import { useCallback } from 'react'
import { useNavigate } from 'react-router-dom'

import { AccountSettingsContext } from '@/lib/account-settings-context'
import { accountPath, devicePath } from '@/lib/routes'

// пункти «Цього пристрою» (решта — «Мій акаунт»)
const DEVICE_TABS = new Set(['appearance', 'sound', 'printers', 'system', 'about'])

/**
 * Налаштування акаунта й цього пристрою — СТОРІНКИ (pages/settings-page.jsx, дизайн 2026-11-19), відкриваються з меню
 * профілю. useAccountSettings()('kep') веде на «Мій акаунт → Ключ КЕП», ('about') — на «Цей пристрій → Про програму».
 */
export function AccountSettingsProvider({ children }) {
  const navigate = useNavigate()
  const open = useCallback(
    (value) => {
      const tab = typeof value === 'string' ? value : undefined
      navigate(tab && DEVICE_TABS.has(tab) ? devicePath(tab) : accountPath(tab))
    },
    [navigate]
  )
  return <AccountSettingsContext.Provider value={open}>{children}</AccountSettingsContext.Provider>
}
