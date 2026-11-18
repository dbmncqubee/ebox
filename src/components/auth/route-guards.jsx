import { Navigate } from 'react-router-dom'
import { useAddProfileMode } from '@/hooks/use-add-profile-mode'
import { useAuth } from '@/hooks/use-auth'

/** Только для вошедших: иначе — на страницу входа. */
export function RequireAuth({ children }) {
  const { currentUser } = useAuth()
  return currentUser ? children : <Navigate to="/login" replace />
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
