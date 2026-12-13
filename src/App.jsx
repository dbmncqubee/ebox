import { lazy, Suspense, useEffect, useState } from 'react'
import { HashRouter, Navigate, Route, Routes } from 'react-router-dom'
import { AppLayout } from '@/components/app/app-layout'
import { BusinessRedirect, OldSettingsRedirect } from '@/components/app/app-menu'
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
  SuppliersPage: () => import('@/pages/suppliers-page'),
  PointsPage: () => import('@/pages/points-page'),
  NetworksListPage: () => import('@/pages/networks-settings-page'),
  NetworkPage: () => import('@/pages/networks-settings-page'),
  NetworkPageRedirect: () => import('@/pages/networks-settings-page'),
  PeoplePage: () => import('@/pages/people-page'),
  SettingsPage: () => import('@/pages/settings-page'),
  StorePage: () => import('@/pages/store-page'),
  NetworkProductsPage: () => import('@/pages/store-page'),
  SalePage: () => import('@/pages/sale-page'),
  ReceiptsPage: () => import('@/pages/receipts-page'),
  NetworkReceiptsPage: () => import('@/pages/receipts-page'),
  StockPage: () => import('@/pages/stock-page'),
  NetworkStockPage: () => import('@/pages/stock-page'),
  StockDocPage: () => import('@/pages/stock-doc-page'),
  JoinPage: () => import('@/pages/join-page'),
  CashierKeyPage: () => import('@/pages/cashier-key-page'),
  ReportsPage: () => import('@/pages/reports-page'),
  SchedulePage: () => import('@/pages/schedule-page'),
  WhatsNewPage: () => import('@/pages/whats-new-page'),
  ReceiptPublicPage: () => import('@/pages/receipt-public-page'),
  RegisterPage: () => import('@/pages/register-page'),
  ForgotPage: () => import('@/pages/password-reset-pages'),
  ResetPage: () => import('@/pages/password-reset-pages'),
  EmailUndoPage: () => import('@/pages/password-reset-pages'),
  PairPage: () => import('@/pages/pair-page'),
}
/*
 * Сторінки — без lazy/Suspense (власник 2026-12-06: «F5 очень долго»). lazy спершу показує порожнє місце, а коли файл
 * готовий, React ще й ПРИТРИМУЄ показ сторінки до 0,3 с (захист від блимання) — таблиця після F5 з’являлась на ~0,3 с пізніше,
 * ніж могла. Тепер: файл уже завантажено — сторінка малюється одразу; ні — каркас показується без неї, а сторінка
 * з’являється звичайним оновленням, щойно файл готовий. Помилка завантаження файла — як і раніше, до ErrorBoundary.
 */
const loadedPages = {}
const loadPage = (name) =>
  PAGE_LOADERS[name]().then((m) => {
    for (const key of Object.keys(PAGE_LOADERS)) if (m[key]) loadedPages[key] = m[key]
    return m[name]
  })
const page = (name) => {
  function Page(props) {
    const [Ready, setReady] = useState(() => loadedPages[name] ?? null)
    useEffect(() => {
      if (Ready) return undefined
      let live = true
      loadPage(name).then(
        (Component) => live && setReady(() => Component),
        (error) =>
          live &&
          setReady(() => () => {
            throw error
          })
      )
      return () => {
        live = false
      }
    }, [Ready])
    return Ready ? <Ready {...props} /> : null
  }
  Page.displayName = name
  return Page
}
const ArchivePage = page('ArchivePage')
const JournalPage = page('JournalPage')
const CustomersPage = page('CustomersPage')
const SuppliersPage = page('SuppliersPage')
const PointsPage = page('PointsPage')
const NetworksListPage = page('NetworksListPage')
const NetworkPage = page('NetworkPage')
const NetworkPageRedirect = page('NetworkPageRedirect')
const PeoplePage = page('PeoplePage')
const SettingsPage = page('SettingsPage')
const StorePage = page('StorePage')
const NetworkProductsPage = page('NetworkProductsPage')
const SalePage = page('SalePage')
const ReceiptsPage = page('ReceiptsPage')
const NetworkReceiptsPage = page('NetworkReceiptsPage')
const StockPage = page('StockPage')
const NetworkStockPage = page('NetworkStockPage')
const StockDocPage = page('StockDocPage')
const JoinPage = page('JoinPage')
const CashierKeyPage = page('CashierKeyPage')
const ReportsPage = page('ReportsPage')
const SchedulePage = page('SchedulePage')
const WhatsNewPage = page('WhatsNewPage')
const ReceiptPublicPage = page('ReceiptPublicPage')
const RegisterPage = page('RegisterPage')
const ForgotPage = page('ForgotPage')
const ResetPage = page('ResetPage')
const EmailUndoPage = page('EmailUndoPage')
const PairPage = page('PairPage')
// головна для гостя сайту — окремим файлом і без фонового довантаження (тим, хто ввійшов, не потрібна)
const LandingPage = lazy(() => import('@/pages/landing-page').then((m) => ({ default: m.LandingPage })))
// договір-оферта й політика конфіденційності — без входу, окремим файлом
const LegalPage = lazy(() => import('@/pages/legal-page').then((m) => ({ default: m.LegalPage })))

/*
 * Сторінка, з якої почнеться показ (адреса під час запуску), — вантажимо одразу, паралельно з рештою запуску, а не після
 * першого показу каркаса (було: файл сторінки просився лише тоді, на ~0,2 с пізніше). Головна, мережа чи точка — це
 * переадресація, найчастіше на касу.
 */
const START_PAGES = [
  [/\/stock\/[^/]+$/, 'StockDocPage'],
  [/\/sale$/, 'SalePage'],
  [/\/products$/, 'StorePage'],
  [/\/receipts$/, 'ReceiptsPage'],
  [/\/stock$/, 'StockPage'],
  [/\/customers$/, 'CustomersPage'],
  [/\/suppliers$/, 'SuppliersPage'],
  [/\/schedule(\/|$)/, 'SchedulePage'],
  [/\/settings\/points$/, 'PointsPage'],
  [/\/settings\/networks$/, 'NetworksListPage'],
  [/\/settings\/networks\/[^/]+(\/[^/]+)?$/, 'NetworkPage'],
  [/\/settings\/people$/, 'PeoplePage'],
  [/\/settings(\/|$)/, 'SettingsPage'],
  [/^\/networks\/[^/]+(\/(stores|warehouses)\/[^/]+)?$/, 'SalePage'],
]
/** boot.jsx: перший показ — коли файл стартової сторінки готовий (index.html вантажить його наперед — мілісекунди). */
export let startPageReady = Promise.resolve()
if (typeof location !== 'undefined') {
  const path = location.hash.replace(/^#/, '').split('?')[0] || '/'
  // головна сайту без входу — сторінка для гостя: касу не вантажимо; програма для Windows — завжди з касою
  const start = path === '/' ? (window.ebox?.desktop ? [null, 'SalePage'] : null) : START_PAGES.find(([pattern]) => pattern.test(path))
  if (start) startPageReady = loadPage(start[1]).catch(() => {})
}

/** Довантажити всі сторінки у фоні (після першого показу програми). */
function preloadPages() {
  const run = () => Object.keys(PAGE_LOADERS).forEach((name) => loadPage(name).catch(() => {}))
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
          <Route path="/journal" element={<JournalPage />} />
          {/* «Що нового» — одна стрічка оновлень сайту, телефона й програми для Windows (власник 2026-12-12, варіант A) */}
          <Route path="/whats-new" element={<WhatsNewPage />} />
          <Route path="/customers" element={<Navigate to="/" replace />} />
          {/* Налаштування — вікно з лівої панелі; старий адрес веде на головну */}
          <Route path="/settings" element={<Navigate to="/" replace />} />

          {/* Торговые сети → магазины и склады. Создание сети — в окне из левой панели. */}
          <Route path="/networks" element={<Navigate to="/" replace />} />
          <Route path="/networks/new" element={<Navigate to="/" replace />} />
          {/* бізнес — перший розділ його меню (рішення власника 2026-11-25, lib/menu) */}
          <Route path="/networks/:networkId" element={<BusinessRedirect />} />
          {/* «Каса» — робоче місце людини або «Де ви сьогодні працюєте?»; «Чеки» й «Облік» — усієї мережі; «Точки» */}
          <Route path="/networks/:networkId/sale" element={<SalePage />} />
          <Route path="/networks/:networkId/receipts" element={<NetworkReceiptsPage />} />
          <Route path="/networks/:networkId/stock" element={<NetworkStockPage />} />
          {/* старі адреси — до 2026-11-25 точки й працівники були в головному меню */}
          <Route path="/networks/:networkId/points" element={<OldSettingsRedirect section="points" />} />
          <Route path="/networks/:networkId/people" element={<OldSettingsRedirect section="people" />} />
          {/* налаштування мережі, магазинів і складів — сторінками; список розділів — у лівій панелі (рішення власника 2026-11-25) */}
          <Route path="/networks/:networkId/settings" element={<SettingsPage />} />
          <Route path="/networks/:networkId/settings/points" element={<PointsPage />} />
          {/* «Мережі» (власник 2026-12-12): сторінка мережі переїхала з «Магазинів і складів», «Назви товарів» — на неї */}
          <Route path="/networks/:networkId/settings/networks" element={<NetworksListPage />} />
          <Route path="/networks/:networkId/settings/networks/:targetId" element={<NetworkPage />} />
          <Route path="/networks/:networkId/settings/networks/:targetId/:part" element={<NetworkPage />} />
          <Route path="/networks/:networkId/settings/points/network" element={<NetworkPageRedirect />} />
          <Route path="/networks/:networkId/settings/names" element={<NetworkPageRedirect />} />
          <Route path="/networks/:networkId/settings/people" element={<PeoplePage />} />
          <Route path="/networks/:networkId/settings/journal" element={<JournalPage />} />
          <Route path="/networks/:networkId/settings/archive" element={<ArchivePage />} />
          <Route path="/networks/:networkId/settings/:section" element={<SettingsPage />} />
          <Route path="/networks/:networkId/settings/:kind/:itemId" element={<SettingsPage />} />
          {/* підсторінка точки зі зведення: каса, працівники, робочий час, постачання (власник 2026-12-09: «страницей … путь назад на любой шаг») */}
          <Route path="/networks/:networkId/settings/:kind/:itemId/:part" element={<SettingsPage />} />
          {/* сторінка всередині підсторінки: ліцензія магазину (…/excise/:id) */}
          <Route path="/networks/:networkId/settings/:kind/:itemId/:part/:sub" element={<SettingsPage />} />
          {/* «Покупці» — свої в кожної мережі чи окремого магазину */}
          <Route path="/networks/:networkId/customers" element={<CustomersPage />} />
          {/* «Постачальники» — правило мережі (lib/rules NETWORK_RULES) */}
          <Route path="/networks/:networkId/suppliers" element={<SuppliersPage />} />
          {/* «Звіти» — підсумки продажу мережі чи магазину (власник 2026-12-12, варіант A; правило «Бачити виручку») */}
          <Route path="/networks/:networkId/reports" element={<ReportsPage />} />
          {/* «Графік» (власник 2026-12-13): свій графік; власнику — працівники й години роботи точок */}
          <Route path="/networks/:networkId/schedule" element={<SchedulePage />} />
          <Route path="/networks/:networkId/schedule/:section" element={<SchedulePage />} />
          <Route path="/networks/:networkId/schedule/:section/:a" element={<SchedulePage />} />
          <Route path="/networks/:networkId/schedule/:section/:a/:b" element={<SchedulePage />} />
          {/* «Товари» мережі — товар один на мережу; залишок у вибраній точці (рішення власника 2026-11-20) */}
          <Route path="/networks/:networkId/products" element={<NetworkProductsPage />} />
          {/* Редактирование сети теперь в окнах; старый адрес ведёт на страницу сети */}
          <Route path="/networks/:networkId/edit" element={<Navigate to=".." relative="path" replace />} />
          <Route path="/networks/:networkId/stores/:itemId" element={<BusinessRedirect point="stores" />} />
          {/* Розділи точки: окремий магазин — тут; точка мережі — на сторінці мережі з цією точкою вибраною */}
          <Route path="/networks/:networkId/stores/:itemId/products" element={<StorePage />} />
          {/* «Каса» магазину: кошик, зміна, оплата (власник і учасники з «Каса») */}
          <Route path="/networks/:networkId/stores/:itemId/sale" element={<SalePage />} />
          {/* «Чеки» магазину: чеки, відкриття й закриття змін */}
          <Route path="/networks/:networkId/stores/:itemId/receipts" element={<ReceiptsPage />} />
          {/* «Облік» магазину: прихід, списання, інвентаризація (список і чернетка документа) */}
          <Route path="/networks/:networkId/stores/:itemId/stock" element={<StockPage />} />
          <Route path="/networks/:networkId/stores/:itemId/stock/:docId" element={<StockDocPage />} />
          {/* Склад — та сама будова, що в магазину: папки → «Товари» і «Облік» (без продажу й чеків) */}
          <Route path="/networks/:networkId/warehouses/:itemId" element={<BusinessRedirect point="warehouses" />} />
          <Route path="/networks/:networkId/warehouses/:itemId/products" element={<StorePage key="warehouses" kind="warehouses" />} />
          <Route path="/networks/:networkId/warehouses/:itemId/stock" element={<StockPage key="warehouses" kind="warehouses" />} />
          <Route
            path="/networks/:networkId/warehouses/:itemId/stock/:docId"
            element={<StockDocPage key="warehouses" kind="warehouses" />}
          />
        </Route>

        {/* Головна для гостя сайту: що вміє EBox (рішення власника 2026-12-02); програма для Windows — одразу «Вхід».
            Відкривається завжди, і після входу — тоді замість «Увійти» / «Спробувати» кнопка «Продовжити роботу» */}
        <Route path="/welcome" element={<LandingPage />} />
        <Route path="/terms" element={<LegalPage />} />
        <Route path="/privacy" element={<LegalPage />} />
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
        <Route path="/cashier-key" element={<CashierKeyPage />} />
        {/* «Забули пароль?» і посилання з листів (власник 2026-12-08): і без входу, і з ним (токен — у #, у журнали не йде) */}
        <Route path="/forgot" element={<ForgotPage />} />
        <Route path="/reset/:token" element={<ResetPage />} />
        <Route path="/email-undo/:token" element={<EmailUndoPage />} />
        {/* QR на комп’ютері каси → телефон підключено до її термінала (власник 2026-12-10) */}
        <Route path="/pair/:code" element={<PairPage />} />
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
