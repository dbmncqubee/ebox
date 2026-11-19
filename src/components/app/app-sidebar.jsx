import { CompactPanel, SectionPanel } from '@/components/app/app-nav'
import { ErrorBoundary } from '@/components/error-boundary'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { useSidebar } from '@/components/ui/sidebar'
import { useMediaQuery } from '@/hooks/use-media-query'

/**
 * Ліва панель (components/app/app-nav.jsx, DESIGN.md «Оболонка»):
 *   від 1280px      — панель розділів 256px (зверху перемикач місця), завжди на місці;
 *   1024–1279px     — одна вузька панель 88px (кнопка магазину, розділи значками з підписами);
 *   до 1024px       — висувна панель («Меню» в нижніх вкладках): та сама панель розділів.
 */
export function AppSidebar() {
  const { isMobile, openMobile, setOpenMobile } = useSidebar()
  const roomy = useMediaQuery('(min-width: 1280px)')
  const close = () => setOpenMobile(false)

  if (isMobile) {
    return (
      <Sheet open={openMobile} onOpenChange={setOpenMobile}>
        <SheetContent side="left" onOpenAutoFocus={(event) => event.preventDefault()} className="w-72 max-w-[calc(100vw-3rem)] gap-0 bg-surface p-0 [&>button]:hidden">
          <SheetHeader className="sr-only">
            <SheetTitle>Меню</SheetTitle>
            <SheetDescription>Бізнеси й розділи</SheetDescription>
          </SheetHeader>
          <div className="safe-top safe-bottom safe-left flex min-h-0 flex-1">
            <ErrorBoundary fallback={null}>
              <SectionPanel onNavigate={close} className="w-auto min-w-0 flex-1" />
            </ErrorBoundary>
          </div>
        </SheetContent>
      </Sheet>
    )
  }

  return (
    <aside className="sticky top-0 z-30 flex h-dvh shrink-0">
      <ErrorBoundary fallback={null}>
        {roomy ? (
          <SectionPanel />
        ) : (
          <CompactPanel />
        )}
      </ErrorBoundary>
    </aside>
  )
}
