import { CompactPanel, SectionPanel } from '@/components/app/app-nav'
import { ErrorBoundary } from '@/components/error-boundary'
import { useSidebar } from '@/components/ui/sidebar'
import { useMediaQuery } from '@/hooks/use-media-query'

/**
 * Ліва панель (components/app/app-nav.jsx, DESIGN.md «Оболонка»; дизайн 2026-11-19):
 *   від 1200px   — панель 256px (картка «де я», розділи з назвами), завжди на місці;
 *   768–1199px   — вузька смуга 88px (кнопка місця, розділи значками з підписами);
 *   до 768px     — лівої панелі немає: угорі «де я» (PhoneTopBar), унизу вкладки (MobileTabBar).
 */
export function AppSidebar() {
  const { isMobile } = useSidebar()
  const roomy = useMediaQuery('(min-width: 1200px)')
  if (isMobile) return null
  return (
    <aside className="sticky top-0 z-30 flex h-dvh shrink-0">
      <ErrorBoundary fallback={null}>{roomy ? <SectionPanel /> : <CompactPanel />}</ErrorBoundary>
    </aside>
  )
}
