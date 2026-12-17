import { useSyncExternalStore } from 'react'

import { CompactPanel, LivePanel, PhonePlacesSheet } from '@/components/app/app-menu'
import { ErrorBoundary } from '@/components/error-boundary'
import { useSidebar } from '@/components/ui/sidebar'
import { useMediaQuery } from '@/hooks/use-media-query'
import { usePeekMenu } from '@/hooks/use-peek-menu'
import { getMenuCompact, setMenuCompact, subscribeMenuMode } from '@/lib/menu-mode'
import { cn } from '@/lib/utils'

/**
 * Ліва панель (components/app/app-menu.jsx, DESIGN.md «Оболонка»):
 *   від 1280px      — меню бізнесу 304px (LivePanel): бізнес, робоче місце, розділи — завжди на місці; кнопкою згортається до
 *                     значків 64px, навели мишу — виїжджає повним поверх сторінки (WidePanel; власник 2026-12-17, варіант C);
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
  if (roomy) return <WidePanel />
  return (
    <div data-menu="narrow" className="w-22 shrink-0">
      <aside className="fixed inset-y-0 left-0 z-30 flex h-dvh">
        <ErrorBoundary fallback={null}>
          <CompactPanel />
        </ErrorBoundary>
      </aside>
    </div>
  )
}

/**
 * ПК: повна панель або згорнута до значків. Це та сама панель, лише вужча: значки стоять на своїх місцях, тож коли вона виїжджає,
 * під мишею лишається той самий розділ. Ширину міняє рамка, а вміст одразу розкладено на повну — назви не «переливаються».
 */
function WidePanel() {
  const compact = useSyncExternalStore(subscribeMenuMode, getMenuCompact, getMenuCompact)
  const { ref, open, show, hide } = usePeekMenu(compact)
  const thin = compact && !open
  return (
    <div data-menu={compact ? 'thin' : 'full'} className={cn('shrink-0', compact ? 'w-16' : 'w-76')}>
      <aside
        ref={ref}
        className={cn(
          'fixed inset-y-0 left-0 flex h-dvh overflow-hidden border-e border-gs-line transition-[width] duration-200 ease-out',
          thin ? 'w-16' : 'w-76',
          // виїхала — над плашкою «Неробочий час» (z-40), під вікнами й списками (z-50)
          open ? 'z-45 shadow-gs-drop' : 'z-30'
        )}
      >
        <ErrorBoundary fallback={null}>
          <LivePanel
            thin={thin}
            onOpen={show}
            onNavigate={compact ? hide : undefined}
            compact={compact}
            onCompact={(next) => {
              hide()
              setMenuCompact(next)
            }}
            className={cn('border-e-0', thin ? 'w-full' : 'w-[calc(19rem-1px)]')}
          />
        </ErrorBoundary>
      </aside>
    </div>
  )
}
