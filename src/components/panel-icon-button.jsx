import { Loader2 } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'

/**
 * Кнопка-іконка нижньої панелі правої панелі (чек, документ, товар): 40×40px, лише іконка;
 * назва — підказкою при наведенні і для диктора (aria-label). busy — замість іконки крутилка.
 * Головна (акцентна) дія — значок зі словом (власник 2026-12-16: «Редагувати», «Друкувати»); withText — слово й на тихій кнопці.
 * Кнопки панелі стоять праворуч через 16px; «Видалити» (якщо є) — ліворуч.
 */
export function PanelIconButton({ label, icon: Icon, busy = false, variant = 'secondary', withText = variant === 'default', disabled, ...props }) {
  if (withText) {
    return (
      <Button type="button" variant={variant} disabled={disabled || busy} {...props}>
        {busy ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Icon aria-hidden="true" />}
        {label}
      </Button>
    )
  }
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button type="button" size="icon" variant={variant} aria-label={label} disabled={disabled || busy} {...props}>
          {busy ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Icon aria-hidden="true" />}
        </Button>
      </TooltipTrigger>
      <TooltipContent>
        {label}
      </TooltipContent>
    </Tooltip>
  )
}
