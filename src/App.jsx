import { lazy, Suspense, useEffect } from 'react'
import { HashRouter, Navigate, Route, Routes } from 'react-router-dom'
import { AppLayout } from '@/components/app/app-layout'
import { CloseAskDialog } from '@/components/close-ask-dialog'
import { NoticeHost } from '@/components/notice-host'
import { FiscalOfflineHost } from '@/components/store/fiscal-offline'
import { GuestOnly, RequireAuth } from '@/components/auth/route-guards'
import { LoginPage } from '@/pages/login-page'
import { NetworksPage } from '@/pages/networks-page'
import { OutOfHours } from '@/components/out-of-hours'

/*
 * Сторінки, крім «Головної» і «Вхід», вантажаться окремими файлами (швидший запуск: менший основний файл).
 * Одразу після запуску, коли програма вільна, усі вони довантажуються у фоні (preloadPages) — далі переходи миттєві
 * й працюють без інтернету. Показ під час завантаження — Suspense у каркасі (components/app/app-layout.jsx).
 */
const PAGE_LOADERS = {
  ArchivePage: () => import('@/pages/archive-page'),
  JournalPage: () => import('@/pages/journal-page'),
  CustomersPage: () => import('@/pages/customers-page'),
  NetworkPage: () => import('@/pages/network-page'),
  StoreHomePage: () => import('@/pages/store-home-page'),
  StorePage: () => import('@/pages/store-page'),
  SalePage: () => import('@/pages/sale-page'),
  ReceiptsPage: () => import('@/pages/receipts-page'),
  StockPage: () => import('@/pages/stock-page'),
  StockDocPage: () => import('@/pages/stock-doc-page'),
  JoinPage: () => import('@/pages/join-page'),
  ReceiptPublicPage: () => import('@/pages/receipt-public-page'),
  RegisterPage: () => import('@/pages/register-page'),
  SettingsPage: () => import('@/pages/settings-page'),
  MorePage: () => import('@/pages/more-page'),
}
const page = (name) => lazy(() => PAGE_LOADERS[name]().then((m) => ({ default: m[name] })))
const ArchivePage = page('ArchivePage')
const JournalPage = page('JournalPage')
const CustomersPage = page('CustomersPage')
const NetworkPage = page('NetworkPage')
const StoreHomePage = page('StoreHomePage')
const StorePage = page('StorePage')
const SalePage = page('SalePage')
const ReceiptsPage = page('ReceiptsPage')
const StockPage = page('StockPage')
const StockDocPage = page('StockDocPage')
const JoinPage = page('JoinPage')
const ReceiptPublicPage = page('ReceiptPublicPage')
const RegisterPage = page('RegisterPage')
const SettingsPage = page('SettingsPage')
const MorePage = page('MorePage')

/** Довантажити всі сторінки у фоні (після першого показу програми). */
function preloadPages() {
  const run = () => Object.values(PAGE_LOADERS).forEach((load) => load().catch(() => {}))
  if (typeof requestIdleCallback === 'function') requestIdleCallback(run, { timeout: 3000 })
  else setTimeout(run, 1500)
}

// HashRouter (адреса вида /#/login) работает и на сайте, и в Electron по file://
export default function App() {
  useEffect(preloadPages, [])
  return (
    <HashRouter>
      {/* сторінки поза каркасом (реєстрація, посилання працівника) — поки вантажаться, порожньо */}
      <Suspense fallback={null}>
      <Routes>
        {/* Все страницы приложения — с боковой панелью */}
        <Route
          element={
            <RequireAuth>
              <AppLayout />
            </RequireAuth>
          }
        >
          <Route index element={<NetworksPage />} />
          <Route path="/archive" element={<ArchivePage />} />
          {/* «Звіти» ПРИХОВАНО (рішення власника 2026-11-19): сторінка pages/reports-page.jsx у git, не підключена */}
          <Route path="/reports" element={<Navigate to="/" replace />} />
          <Route path="/journal" element={<JournalPage />} />
          <Route path="/customers" element={<Navigate to="/" replace />} />
          {/* Налаштування — у кожного обʼєкта свої сторінки (дизайн 2026-11-19): акаунт і цей пристрій — з меню профілю */}
          <Route path="/settings" element={<Navigate to="/" replace />} />
          <Route path="/account/:tab?" element={<SettingsPage key="account" scope="account" />} />
          <Route path="/device/:tab?" element={<SettingsPage key="device" scope="device" />} />
          {/* «Ще» на телефоні: решта розділів і налаштування окремими пунктами */}
          <Route path="/more" element={<MorePage />} />

          {/* Торговые сети → магазины и склады. Создание сети — в окне из левой панели. */}
          <Route path="/networks" element={<Navigate to="/" replace />} />
          <Route path="/networks/new" element={<Navigate to="/" replace />} />
          <Route path="/networks/:networkId" element={<NetworkPage />} />
          {/* «Покупці» — свої в кожної мережі чи окремого магазину */}
          <Route path="/networks/:networkId/customers" element={<CustomersPage />} />
          {/* налаштування мережі (спільне для всіх точок) і точки (лише вона) */}
          <Route path="/networks/:networkId/settings/:tab?" element={<SettingsPage key="network" scope="network" />} />
          <Route path="/networks/:networkId/stores/:itemId/settings/:tab?" element={<SettingsPage key="stores" scope="point" kind="stores" />} />
          <Route path="/networks/:networkId/warehouses/:itemId/settings/:tab?" element={<SettingsPage key="warehouses" scope="point" kind="warehouses" />} />
          <Route path="/networks/:networkId/reports" element={<Navigate to="/" replace />} />
          {/* Редактирование сети теперь в окнах; старый адрес ведёт на страницу сети */}
          <Route path="/networks/:networkId/edit" element={<Navigate to=".." relative="path" replace />} />
          <Route
            path="/networks/:networkId/stores/:itemId"
            element={<StoreHomePage />}
          />
          {/* Розділи магазину — окремі сторінки (на сторінці магазину вони — папки) */}
          <Route path="/networks/:networkId/stores/:itemId/products" element={<StorePage />} />
          {/* «Каса» магазину: кошик, зміна, оплата (власник і учасники з «Каса») */}
          <Route path="/networks/:networkId/stores/:itemId/sale" element={<SalePage />} />
          {/* «Звіти» магазину: чеки, відкриття й закриття змін */}
          <Route path="/networks/:networkId/stores/:itemId/receipts" element={<ReceiptsPage />} />
          <Route path="/networks/:networkId/stores/:itemId/reports" element={<Navigate to="/" replace />} />
          {/* «Облік» магазину: прихід, списання, інвентаризація (список і чернетка документа) */}
          <Route path="/networks/:networkId/stores/:itemId/stock" element={<StockPage />} />
          <Route path="/networks/:networkId/stores/:itemId/stock/:docId" element={<StockDocPage />} />
          {/* Склад — та сама будова, що в магазину: папки → «Товари» і «Облік» (без продажу й чеків) */}
          <Route path="/networks/:networkId/warehouses/:itemId" element={<StoreHomePage key="warehouses" kind="warehouses" />} />
          <Route path="/networks/:networkId/warehouses/:itemId/products" element={<StorePage key="warehouses" kind="warehouses" />} />
          <Route path="/networks/:networkId/warehouses/:itemId/stock" element={<StockPage key="warehouses" kind="warehouses" />} />
          <Route
            path="/networks/:networkId/warehouses/:itemId/stock/:docId"
            element={<StockDocPage key="warehouses" kind="warehouses" />}
          />
        </Route>

        {/* Вход и регистрация — без панели */}
        <Route
          path="/login"
          element={
            <GuestOnly>
              <LoginPage />
            </GuestOnly>
          }
        />
        <Route
          path="/register"
          element={
            <GuestOnly>
              <RegisterPage />
            </GuestOnly>
          }
        />
        {/* працівник за одноразовим посиланням від власника: задати пароль і увійти (і на пристрої з іншим профілем) */}
        <Route path="/join" element={<JoinPage />} />
        {/* електронний чек для покупця — без входу, за секретним посиланням (lib/ereceipt) */}
        <Route path="/r/:publicId" element={<ReceiptPublicPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
      </Suspense>
      {/* на всіх екранах (і на «Вхід»): сповіщення внизу по центру (напр. «Оновлення готове»)
        і «Закрити EBox?» програми для Windows */}
      <NoticeHost />
      <CloseAskDialog />
      {/* «ДПС не відповідає — перейти в офлайн?» для кас (lib/fiscal) */}
      <FiscalOfflineHost />
      {/* працівник поза робочим часом (сервер: OUT_OF_HOURS) */}
      <OutOfHours />
    </HashRouter>
  )
}
