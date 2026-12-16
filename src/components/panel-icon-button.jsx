import { Loader2 } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Hint, Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'

/**
 * Кнопка нижньої панелі правої панелі (чек, документ, товар): 40px, значок зі словом (власник 2026-12-17: «иконка + текст»).
 * label — повна назва (для диктора й підказки); text — коротке слово на кнопці, коли назва довга. busy — замість значка крутилка.
 * Друк усюди зветься «Друк». iconOnly — лише значок, назва підказкою: тільки для «закрити» (×).
 * Кнопки панелі стоять праворуч через 16px; «Видалити» (якщо є) — ліворуч.
 */
export function PanelIconButton({ label, icon: Icon, busy = false, variant = 'secondary', text = label, iconOnly = false, disabled, ...props }) {
  if (!iconOnly) {
    const button = (
      <Button type="button" variant={variant} aria-label={text === label ? undefined : label} disabled={disabled || busy} {...props}>
        {busy ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Icon aria-hidden="true" />}
        {text}
      </Button>
    )
    return text === label ? button : <Hint label={label}>{button}</Hint>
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
