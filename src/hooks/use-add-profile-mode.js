import { useSearchParams } from 'react-router-dom'

/** Режим «Додати профіль»: /login?add=1 или /register?add=1. */
export function useAddProfileMode() {
  const [params] = useSearchParams()
  return params.get('add') === '1'
}

/**
 * Вхід чи реєстрація за посиланням у мережу (/login?invite=…, /register?invite=…, server/members.js): куди далі після входу
 * (назад на сторінку посилання — там людину додасть само) і з якими параметрами інша сторінка входу.
 */
export function useInviteParam() {
  const [params] = useSearchParams()
  const invite = params.get('invite') ?? ''
  const add = params.get('add') === '1'
  const query = (extra = {}) => {
    const q = new URLSearchParams({ ...(add ? { add: '1' } : {}), ...(invite ? { invite } : {}), ...extra }).toString()
    return q ? `?${q}` : ''
  }
  return { invite, next: invite ? `/join?invite=${encodeURIComponent(invite)}&auto=1` : '/', query }
}
