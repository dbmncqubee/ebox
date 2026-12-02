import { Navigate } from 'react-router-dom'
import { useAddProfileMode } from '@/hooks/use-add-profile-mode'
import { useAuth } from '@/hooks/use-auth'

const isDesktopApp = () => typeof window !== 'undefined' && Boolean(window.ebox?.desktop)

/**
 * Только для вошедших. Гість САЙТУ з будь-якої адреси (головна, старе посилання, після виходу чи коли вхід скінчився)
 * бачить сторінку привітання про EBox (/welcome, рішення власника 2026-12-02: «головна — привітання»);
 * програма для Windows — одразу «Вхід».
 */
export function RequireAuth({ children }) {
  const { currentUser } = useAuth()
  if (currentUser) return children
  return <Navigate to={isDesktopApp() ? '/login' : '/welcome'} replace />
}

/**
 * Только для гостей: вошедшего пользователя ведём на главную.
 * Исключение — режим «Додати профіль», когда нужно войти в ещё один аккаунт.
 */
export function GuestOnly({ children }) {
  const { currentUser } = useAuth()
  const addMode = useAddProfileMode()
  return currentUser && !addMode ? <Navigate to="/" replace /> : children
}
