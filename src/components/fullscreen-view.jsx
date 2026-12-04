import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { cn } from '@/lib/utils'

/**
 * Перегляд у ПОВНОРОЗМІРНОМУ вікні (фото товару, документ): вікно на ВЕСЬ екран програми — від краю
 * до краю, без заокруглень і рамки, з тими самими частинами, що й усі вікна:
 *   верхня панель — назва й підпис сірим (напр. «2 / 3») → × праворуч;
 *   вміст — 16px від країв (прокручується лише він);
 *   нижня панель (footer) — мініатюри фото / «Друкувати» документа; немає — панелі немає.
 * Закривається × або Esc.
 */
export function FullscreenView({ open, onOpenChange, title, caption, onKeyDown, footer, footerClassName, bodyClassName, children }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        data-fullscreen=""
        className="sm:top-0 sm:left-0 sm:h-dvh sm:max-h-none sm:w-full sm:max-w-none sm:translate-x-0 sm:translate-y-0 sm:rounded-none sm:border-0"
        bodyClassName={bodyClassName}
        onKeyDown={onKeyDown}
      >
        <DialogHeader>
          <DialogTitle className="flex min-w-0 items-baseline gap-2">
            <span className="truncate">{title}</span>
            {caption && <span className="shrink-0 text-sm font-normal text-muted-foreground tabular-nums">{caption}</span>}
          </DialogTitle>
        </DialogHeader>
        {children}
        {footer && <DialogFooter className={cn('sm:justify-end', footerClassName)}>{footer}</DialogFooter>}
      </DialogContent>
    </Dialog>
  )
}
