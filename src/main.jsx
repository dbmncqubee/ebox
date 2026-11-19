// ПЕРШИМ: синхронізація ловить записи всіх модулів даних (черга дій, робота без інтернету)
import { startSync } from '@/lib/sync'
import { startPhotoMigration } from '@/lib/photo-migrate'
// програма для Windows: оновлення інтерфейсу й F5 / Ctrl+R (як у браузері) — одразу під час запуску
import '@/lib/desktop-update'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from '@/App'
import { ErrorBoundary } from '@/components/error-boundary'
import { Button } from '@/components/ui/button'
// шрифти — у програмі (працюють без інтернету): Inter і значки Google Material Symbols Rounded
import '@fontsource-variable/inter'
import 'material-symbols/rounded.css'
import '@/index.css'
import { applyTheme } from '@/lib/theme'

// тема (вкладка «Вигляд») і стеження за темою системи
applyTheme()

// синхронізація з сервером: одразу, щохвилини, з’явився інтернет, змінився профіль (lib/sync.js)
startSync()
startPhotoMigration()

// Последняя страховка: вместо пустого белого экрана — сообщение и кнопка.
// Обычно до сюда ошибки не доходят — их ловят обработчики внутри каркаса.
const appCrash = (
  <main className="safe-area flex min-h-dvh items-center justify-center p-4">
    <div className="flex max-w-sm flex-col items-center gap-4 text-center">
      <div className="flex flex-col gap-1.5">
        <h1 className="text-total leading-[1.15]">Щось пішло не так</h1>
        <p className="text-sm text-muted-foreground">Оновіть сторінку, щоб продовжити роботу.</p>
      </div>
      <Button type="button" onClick={() => window.location.reload()}>
        Оновити сторінку
      </Button>
    </div>
  </main>
)

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <ErrorBoundary fallback={appCrash}>
      <App />
    </ErrorBoundary>
  </StrictMode>
)
