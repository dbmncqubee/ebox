import { useSyncExternalStore } from 'react'

import { PhoneDrawer, Ribbon, TreePanel } from '@/components/app/obsidian-shell'
import { ErrorBoundary } from '@/components/error-boundary'
import { useSidebar } from '@/components/ui/sidebar'
import { getPanelOpen, subscribeTabs } from '@/lib/tabs'

/**
 * Ліва частина вікна (Obsidian, етап 2, 2026-11-28; components/app/obsidian-shell.jsx):
 *   від 1024px — стрічка 44 + панель-дерево 256 (ховається кнопкою вгорі стрічки);
 *   до 1024px  — панелі немає: шапка «де працюю» → шторка, нижні вкладки + «Ще» (телефон — етап 5).
 */
export function AppSidebar() {
  const { isMobile } = useSidebar()
  const open = useSyncExternalStore(subscribeTabs, getPanelOpen, getPanelOpen)

  if (isMobile) {
    return (
      <ErrorBoundary fallback={null}>
        <PhoneDrawer />
      </ErrorBoundary>
    )
  }

  // прибита до вікна (fixed), порожній блок тієї ж ширини тримає місце в рядку
  return (
    <div className={open ? 'w-75 shrink-0' : 'w-11 shrink-0'}>
      <aside className="fixed inset-y-0 left-0 z-30 flex h-dvh">
        <ErrorBoundary fallback={null}>
          <Ribbon />
          {open && <TreePanel />}
        </ErrorBoundary>
      </aside>
    </div>
  )
}
