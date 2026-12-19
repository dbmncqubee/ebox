/**
 * Запуск програми — після того, як сховище даних на пристрої готове (main.jsx → lib/device-storage.js).
 * ПЕРШИМ тут: синхронізація ловить записи всіх модулів даних (черга дій, робота без інтернету).
 */
import { installErrorReporting } from '@/lib/error-report'
import { startSync } from '@/lib/sync'
import { startPhotoMigration } from '@/lib/photo-migrate'
import { startTerminalHost } from '@/lib/terminal-host'
import { startDeviceTerminals } from '@/lib/device-terminals'
import { startReceiptJobs } from '@/lib/receipt-jobs'
// програма для Windows: оновлення інтерфейсу й F5 / Ctrl+R (як у браузері) — одразу під час запуску
import '@/lib/desktop-update'
// ширина смуги прокрутки цього пристрою → --scrollbar (рівні поля у вікнах, components/ui/dialog)
import { measureScrollbar } from '@/lib/scrollbar-width'
// шрифт інтерфейсу — Inter (кирилиця включно); свої метрики — текст по оптичному центру рядка (src/inter.css)
import '@/inter.css'
// перевірка форм (zod) — без генерування коду рядком: сайт має обов’язкову CSP без 'unsafe-eval' (аудит 2026-12-08)
import { config as zodConfig } from 'zod'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App, { startPageReady } from '@/App'
import { ErrorBoundary } from '@/components/error-boundary'
import { Button } from '@/components/ui/button'
import '@/index.css'
import { applyTheme } from '@/lib/theme'

// звіти про помилки на наш сервер (lib/error-report.js) — найпершим, щоб ловити й помилки запуску
installErrorReporting()
measureScrollbar()
zodConfig({ jitless: true })

// Сайт: коротку адресу (ebox.org.ua, без «#/…») набрали чи відкрили посиланням — головна з привітанням, і після входу
// (рішення власника 2026-12-02; там «Продовжити роботу»). F5 / «Оновити» лишає там, де був; програма для Windows — одразу програма.
function openWelcomeOnShortAddress() {
  if (window.ebox?.desktop || window.location.protocol === 'file:') return
  if (!/^#?\/?$/.test(window.location.hash)) return
  const entry = performance.getEntriesByType?.('navigation')?.[0]
  if (entry && entry.type !== 'navigate') return
  window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}#/welcome`)
}
openWelcomeOnShortAddress()

// тема (вкладка «Вигляд») і стеження за темою системи
applyTheme()

// синхронізація з сервером: одразу, щохвилини, з’явився інтернет, змінився профіль (lib/sync.js)
startSync()
startPhotoMigration()
// програма для Windows: оплати з телефонів — на термінал каси (lib/terminal-host.js)
startTerminalHost()
// програма для Windows: термінали цього комп’ютера — перенести ті, що раніше налаштовували в касах (lib/device-terminals.js)
startDeviceTerminals()
// чеки, що не встигли дійти до ДПС (обрив, програму закрили), — надіслати (lib/receipt-jobs.js)
startReceiptJobs()

// Последняя страховка: вместо пустого белого экрана — сообщение и кнопка.
// Обычно до сюда ошибки не доходят — их ловят обработчики внутри каркаса.
const appCrash = (
  <main className="safe-area flex min-h-dvh items-center justify-center p-3">
    <div className="flex max-w-sm flex-col items-center gap-3 text-center">
      <div className="flex flex-col gap-1.5">
        <h1 className="text-2xl font-semibold tracking-tight leading-[1.15]">Щось пішло не так</h1>
        <p className="text-sm text-muted-foreground">Оновіть сторінку, щоб продовжити роботу.</p>
      </div>
      <Button type="button" onClick={() => window.location.reload()}>
        Оновити сторінку
      </Button>
    </div>
  </main>
)

// Перший показ — разом зі стартовою сторінкою (App.jsx, startPageReady): каркас і таблиця одним кадром. Вимірювання
// 2026-12-06 (8 000 товарів, F5): так уся сторінка готова за 0,55 с проти 0,69–0,72 (каркас окремо, сторінка потім), на
// повільному процесорі — 2,0 проти 2,7–3,0 с. Файл сторінки index.html вантажить наперед — чекаємо мілісекунди; перший запуск
// без кешу — не довше 250 мс, далі каркас, а сторінка — щойно файл готовий.
const render = () =>
  createRoot(document.getElementById('root')).render(
    <StrictMode>
      <ErrorBoundary fallback={appCrash}>
        <App />
      </ErrorBoundary>
    </StrictMode>
  )
Promise.race([startPageReady, new Promise((resolve) => setTimeout(resolve, 250))]).then(render)
