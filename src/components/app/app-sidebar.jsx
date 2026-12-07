import { CompactPanel, LivePanel, PhonePlacesSheet } from '@/components/app/app-menu'
import { ErrorBoundary } from '@/components/error-boundary'
import { useSidebar } from '@/components/ui/sidebar'
import { useMediaQuery } from '@/hooks/use-media-query'

/**
 * Ліва панель (components/app/app-menu.jsx, DESIGN.md «Оболонка»):
 *   від 1280px      — меню бізнесу 304px (LivePanel): бізнес, робоче місце, розділи — завжди на місці;
 *   1024–1279px     — одна вузька панель 88px (кнопка бізнесу, розділи значками з підписами);
 *   до 1024px       — панелі немає: шапка «де працюю» → шторка з робочим місцем і бізнесами, нижні вкладки + «Ще» (варіант 2, 2026-11-20).
 */
export function AppSidebar() {
  const { isMobile } = useSidebar()
  const roomy = useMediaQuery('(min-width: 1280px)')

  // телефон: бічної панелі немає — шторка «Місця» знизу (відкривається першим рядком шторки «Ще», PhonePlaceRow)
  if (isMobile) {
    return (
      <ErrorBoundary fallback={null}>
        <PhonePlacesSheet />
      </ErrorBoundary>
    )
  }

  // панель прибита до вікна (fixed), а не «липне» (sticky): коли гортають сторінку, Windows перемальовувала її — кнопки внизу
  // ледь здригались (рішення власника 2026-11-26). Порожній блок тієї ж ширини тримає місце в рядку.
  return (
    <div className={roomy ? 'w-76 shrink-0' : 'w-22 shrink-0'}>
      <aside className="fixed inset-y-0 left-0 z-30 flex h-dvh">
        <ErrorBoundary fallback={null}>
          {roomy ? (
            <LivePanel />
          ) : (
            <CompactPanel />
          )}
        </ErrorBoundary>
      </aside>
    </div>
  )
}
