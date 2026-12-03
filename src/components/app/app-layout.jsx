import { Suspense } from 'react'
import { Outlet, useLocation } from 'react-router-dom'
import { SidebarInset, SidebarProvider, useSidebar } from '@/components/ui/sidebar'
import { AppSidebar } from '@/components/app/app-sidebar'
import { isFullscreenPage, MobileTabBar, MobileTopBar } from '@/components/app/app-menu'
import { AccountSettingsProvider } from '@/components/account/account-settings-dialog'
import { CreatePlaceProvider } from '@/components/networks/create-place-dialog'
import { ErrorBoundary } from '@/components/error-boundary'
import { NotificationsDialog } from '@/components/notifications-dialog'
import { SyncDialog } from '@/components/app/sync-dialog'
import { PageError } from '@/components/page-error'
import { useShiftAutoClose } from '@/hooks/use-shift-auto-close'
import { LockScreen } from '@/components/lock-screen'
import { useLock } from '@/lib/lock'
import { useAuth } from '@/hooks/use-auth'
import { useFirstPull } from '@/hooks/use-first-pull'
import { Loader2 } from 'lucide-react'

/** Перший вхід на пристрої: замість порожніх сторінок — «Завантажуємо дані…» по центру (секунда-дві, далі — уся програма). */
function FirstLoadScreen() {
  return (
    <div role="status" aria-live="polite" className="flex min-h-dvh w-full flex-col items-center justify-center gap-3 bg-background text-sm text-muted-foreground">
      <Loader2 aria-hidden="true" className="size-5 animate-spin" />
      Завантажуємо дані…
    </div>
  )
}

/**
 * Каркас усіх сторінок, крім входу й реєстрації: навігація (ліворуч на ПК, унизу на телефоні) + вміст.
 * Вигляд навігації залежить лише від ширини екрана (components/app/app-menu.jsx).
 */
export function AppLayout() {
  return (
    <SidebarProvider>
      <AppShell />
    </SidebarProvider>
  )
}

function AppShell() {
  const { isMobile, setOpenMobile } = useSidebar()
  const { pathname } = useLocation()
  // зміни закриваються самі в час із налаштування «Автозакриття зміни» мережі (і поки пристрій заблоковано)
  useShiftAutoClose()
  const { locked } = useLock()
  const { currentUser } = useAuth()
  const dataReady = useFirstPull(currentUser?.id)
  const fullscreen = isFullscreenPage(pathname)

  // Магазин / склад створено — на телефоні ховаємо панель, щоб було видно його сторінку.
  const onPlaceCreated = () => {
    if (isMobile) setOpenMobile(false)
  }

  // заблоковано — лише «Хто працює?»: програма (панель, сторінки, вікна) не відкривається, поки не введуть ПІН.
  // Кошик і зміна лишаються в сховищі, синхронізація йде у фоні.
  if (locked) return <LockScreen />

  // перший вхід на цьому пристрої (чи інший профіль) — поки не прийшли дані з сервера, не показуємо порожніх сторінок
  if (!dataReady) return <FirstLoadScreen />

  return (
    <AccountSettingsProvider>
      <CreatePlaceProvider onCreated={onPlaceCreated}>
        {/* режим каси — на весь екран, без лівої панелі (рішення власника 2026-12-01): вихід — «Вийти з каси» біля пошуку */}
        {!(fullscreen && !isMobile) && <AppSidebar />}
        <SidebarInset className="safe-top safe-right safe-bottom min-w-0 max-lg:safe-left">
          {/* край → вміст: 8px з усіх боків, як між кнопками (рішення власника 2026-11-19); на телефоні внизу — місце під вкладки (68px + 8) */}
          {/* телефон: угорі «де я» (тап — шторка «Місця»), сповіщення */}
          <MobileTopBar />
          <main className="flex flex-1 flex-col p-3 max-lg:pt-0 max-lg:pb-24 lg:p-3">
            {/* Ошибка страницы ломает только контент — левая панель остаётся.
              key: при переходе на другую страницу ошибка сбрасывается. */}
            <ErrorBoundary key={pathname} fallback={(reset) => <PageError onRetry={reset} />}>
              {/* сторінка вантажиться окремим файлом (App.jsx) — панель лишається, вміст на мить порожній */}
              <Suspense fallback={null}>
                <Outlet />
              </Suspense>
            </ErrorBoundary>
          </main>
          <MobileTabBar />
        </SidebarInset>
        {/* вікно «Сповіщення» — з кнопки в лівій панелі */}
        <NotificationsDialog />
        {/* вікно «Синхронізація» — з кнопки-хмари: стан і черга дій */}
        <SyncDialog />
      </CreatePlaceProvider>
    </AccountSettingsProvider>
  )
}
