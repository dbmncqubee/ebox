import { Suspense } from 'react'
import { Outlet, useLocation } from 'react-router-dom'
import { SidebarInset, SidebarProvider, useSidebar } from '@/components/ui/sidebar'
import { AppSidebar } from '@/components/app/app-sidebar'
import { MobileTabBar, PhoneTopBar } from '@/components/app/app-nav'
import { AccountSettingsProvider } from '@/components/account/account-settings-dialog'
import { PlaceSettingsProvider } from '@/components/networks/place-settings-provider'
import { CreatePlaceProvider } from '@/components/networks/create-place-dialog'
import { ErrorBoundary } from '@/components/error-boundary'
import { NotificationsDialog } from '@/components/notifications-dialog'
import { SyncDialog } from '@/components/app/sync-dialog'
import { PageError } from '@/components/page-error'
import { useShiftAutoClose } from '@/hooks/use-shift-auto-close'
import { LockScreen } from '@/components/lock-screen'
import { useLock } from '@/lib/lock'
import { useRememberPlace } from '@/lib/current-place'

/**
 * Каркас усіх сторінок, крім входу й реєстрації: навігація (ліворуч на ПК, унизу на телефоні) + вміст.
 * Вигляд навігації залежить лише від ширини екрана (components/app/app-nav.jsx).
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
  // «де я»: місце з адреси запамʼятовуємо — на «Головній» і в «Журналі» панель лишається на ньому
  useRememberPlace()
  const { locked } = useLock()

  // Магазин / склад створено — на телефоні ховаємо панель, щоб було видно його сторінку.
  const onPlaceCreated = () => {
    if (isMobile) setOpenMobile(false)
  }

  // заблоковано — лише «Хто працює?»: програма (панель, сторінки, вікна) не відкривається, поки не введуть ПІН.
  // Кошик і зміна лишаються в сховищі, синхронізація йде у фоні.
  if (locked) return <LockScreen />

  return (
    <AccountSettingsProvider>
      <CreatePlaceProvider onCreated={onPlaceCreated}>
        <PlaceSettingsProvider>
        {/* м’яке розмите світло позаду всього (index.css .ambient-light) */}
        <div aria-hidden="true" className="ambient-light" />
        <AppSidebar />
        <SidebarInset className="safe-right safe-bottom min-w-0 max-md:safe-left md:safe-top">
          {/* телефон: угорі «де я» і сповіщення */}
          <PhoneTopBar />
          {/* край → вміст: 16px на телефоні, 24px від 768; на телефоні внизу — місце під вкладки */}
          <main className="flex flex-1 flex-col p-4 max-md:pb-20 md:p-6">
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
        </PlaceSettingsProvider>
      </CreatePlaceProvider>
    </AccountSettingsProvider>
  )
}
