import { useCallback, useEffect, useSyncExternalStore } from 'react'

import { checkTerminalStatus, subscribeTerminalStatus, terminalReachableHere, terminalStatusOf } from '@/lib/terminal'

const POLL_MS = 2 * 60 * 1000

/**
 * Стан термінала каси: { state: 'checking' | 'ok' | 'down', at, message? } або null.
 * poll — перевіряти самому: одразу (щойно відкрили зміну), далі раз на 2 хв, при поверненні у вікно й коли
 * з’явилась мережа. Вмикати в ОДНОМУ місці (кнопка зміни в шапці кошика), решта лише читає стан.
 * → { status, recheck }.
 */
export function useTerminalStatus(terminal, { poll = false } = {}) {
  const status = useSyncExternalStore(subscribeTerminalStatus, () => terminalStatusOf(terminal))
  const host = terminal?.connection === 'usb' ? 'usb' : terminal ? `${terminal.host}:${terminal.port}` : ''
  const recheck = useCallback(() => terminal && checkTerminalStatus(terminal), [host]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!poll || !host || !terminalReachableHere(terminal)) return
    recheck()
    const timer = setInterval(recheck, POLL_MS)
    const onFocus = () => {
      // повернулись у вікно, а стан давніший за хвилину — перевірити
      const at = terminalStatusOf(terminal)?.at ?? 0
      if (Date.now() - at > 60 * 1000) recheck()
    }
    window.addEventListener('focus', onFocus)
    window.addEventListener('online', recheck)
    return () => {
      clearInterval(timer)
      window.removeEventListener('focus', onFocus)
      window.removeEventListener('online', recheck)
    }
  }, [poll, host, recheck]) // eslint-disable-line react-hooks/exhaustive-deps

  return { status, recheck }
}
