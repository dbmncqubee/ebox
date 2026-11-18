/**
 * Экран авторизации: карточка по центру.
 * Внешний слой учитывает «чёлку» (safe-area), внутренний задаёт отступы
 * от краёв экрана: 16px → 24px (sm) → 32px (lg).
 */
export function AuthLayout({ children }) {
  return (
    <main className="safe-area flex min-h-dvh flex-col">
      <div className="flex flex-1 items-center justify-center p-4">
        {children}
      </div>
    </main>
  )
}
