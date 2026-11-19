import { CompactPanel, SectionPanel } from '@/components/app/places-panel'
import { ErrorBoundary } from '@/components/error-boundary'
import { useSidebar } from '@/components/ui/sidebar'
import { useMediaQuery } from '@/hooks/use-media-query'

/**
 * Ліва панель (components/app/places-panel.jsx — як була до редизайну, рішення власника 2026-11-19):
 *   від 1280px   — панель 256px (пошук, Головна / Журнал / Архів, «Ваші місця» з розділами під відкритим місцем);
 *   768–1279px   — вузька панель 88px (кнопка вибору місця, розділи значками з підписами);
 *   до 768px     — лівої панелі немає: угорі «де я», унизу вкладки (components/app/app-nav.jsx).
 */
export function AppSidebar() {
  const { isMobile } = useSidebar()
  const roomy = useMediaQuery('(min-width: 1280px)')
  if (isMobile) return null
  return (
    <aside className="sticky top-0 z-30 flex h-dvh shrink-0">
      <ErrorBoundary fallback={null}>{roomy ? <SectionPanel /> : <CompactPanel />}</ErrorBoundary>
    </aside>
  )
}
