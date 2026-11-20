import { CompactPanel, LivePanel, PhonePlacesSheet } from '@/components/app/app-nav'
import { ErrorBoundary } from '@/components/error-boundary'
import { useSidebar } from '@/components/ui/sidebar'
import { useMediaQuery } from '@/hooks/use-media-query'

/**
 * Ліва панель (components/app/app-nav.jsx, DESIGN.md «Оболонка»):
 *   від 1280px      — «Живі місця» 304px (LivePanel): дерево місць зі станом і шестернями, завжди на місці;
 *   1024–1279px     — одна вузька панель 88px (кнопка магазину, розділи значками з підписами);
 *   до 1024px       — панелі немає: шапка «де я» → шторка «Місця», нижні вкладки + «Ще» (варіант 2, 2026-11-20).
 */
export function AppSidebar() {
  const { isMobile } = useSidebar()
  const roomy = useMediaQuery('(min-width: 1280px)')

  // телефон: бічної панелі немає — шторка «Місця» знизу (відкривається з шапки, MobileTopBar)
  if (isMobile) {
    return (
      <ErrorBoundary fallback={null}>
        <PhonePlacesSheet />
      </ErrorBoundary>
    )
  }

  return (
    <aside className="sticky top-0 z-30 flex h-dvh shrink-0">
      <ErrorBoundary fallback={null}>
        {roomy ? (
          <LivePanel />
        ) : (
          <CompactPanel />
        )}
      </ErrorBoundary>
    </aside>
  )
}
