import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { useSheetDrag } from '@/hooks/use-sheet-drag'

/**
 * Шторка знизу на телефоні з «ручкою» — потягнути за верх униз, щоб закрити (hooks/use-sheet-drag). Спільна для «Де я» й
 * «Ще» (components/app/app-menu) і вибору «З накладної» (components/stock/invoice-entry).
 * heading — показати назву над вмістом (інакше назва лише для читачів екрана); знизу — відступ на безпечну зону.
 */
export function PhoneSheet({ open, onOpenChange, title, description, heading = false, children }) {
  const drag = useSheetDrag(() => onOpenChange(false))
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="bottom" showCloseButton={false} onOpenAutoFocus={(event) => event.preventDefault()} className="max-h-[85dvh] gap-0 rounded-t-window border-0 p-0 shadow-gs-border">
        <SheetHeader className="sr-only">
          <SheetTitle>{title}</SheetTitle>
          <SheetDescription>{description}</SheetDescription>
        </SheetHeader>
        {/* «ручка»: за неї (і за смугу 24px угорі) шторку тягнуть униз; місця не займає більше, ніж раніше */}
        <div {...drag} aria-hidden="true" className="relative z-10 -mb-3 flex shrink-0 cursor-grab touch-none justify-center pt-2 pb-3 active:cursor-grabbing">
          <span className="h-1 w-10 rounded-full bg-muted-foreground/30" />
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-3 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          {heading && (
            <p aria-hidden="true" className="px-4 pb-3 text-base font-semibold">
              {title}
            </p>
          )}
          {children}
        </div>
      </SheetContent>
    </Sheet>
  )
}
