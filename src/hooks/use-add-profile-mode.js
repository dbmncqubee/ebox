import { useSearchParams } from 'react-router-dom'

/** Режим «Додати профіль»: /login?add=1 или /register?add=1. */
export function useAddProfileMode() {
  const [params] = useSearchParams()
  return params.get('add') === '1'
}
