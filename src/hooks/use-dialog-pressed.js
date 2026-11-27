import { useEffect, useState } from 'react'

const DIALOG = '[role=dialog],[role=alertdialog]'

/**
 * Кнопка, що відкриває вікно, світиться, поки це вікно відкрите (рішення власника 2026-11-21):
 * press() — натиснули; pressed скидається, щойно у сторінці не лишилось жодного вікна
 * (або вікно так і не з’явилось за 5 с).
 */
export function useDialogPressed() {
  const [pressed, setPressed] = useState(false)
  useEffect(() => {
    if (!pressed) return
    let seen = false
    const check = () => {
      if (document.querySelector(DIALOG)) seen = true
      else if (seen) setPressed(false)
    }
    const observer = new MutationObserver(check)
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['role', 'data-state'] })
    const timer = setTimeout(() => {
      if (!seen) setPressed(false)
    }, 5000)
    check()
    return () => {
      observer.disconnect()
      clearTimeout(timer)
    }
  }, [pressed])
  return [pressed, () => setPressed(true)]
}
