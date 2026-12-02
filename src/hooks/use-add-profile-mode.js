import { useSearchParams } from 'react-router-dom'

/** Режим «Додати профіль»: /login?add=1 или /register?add=1. */
export function useAddProfileMode() {
  const [params] = useSearchParams()
  return params.get('add') === '1'
}

/** Посилання між входом і реєстрацією з тим самим режимом «Додати профіль»: '?add=1' або ''. */
export function useAuthQuery() {
  return useAddProfileMode() ? '?add=1' : ''
}
