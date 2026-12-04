import { Loader2 } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { useBackgroundTasks } from '@/lib/background-tasks'
import { cn } from '@/lib/utils'

/**
 * Індикатор фонових завдань (lib/background-tasks.js) — поруч із кнопкою синхронізації: у лівій панелі, у вузькій панелі,
 * у шапці телефона. Немає завдань — кнопки немає. Коло крутиться, на ньому — скільки завдань; натиснули — список:
 * назва, що зараз робиться, смуга поступу.
 */
export function TasksButton({ compact = false }) {
  const tasks = useBackgroundTasks()
  if (!tasks.length) return null
  const label = tasks.length === 1 ? `Фонове завдання: ${tasks[0].title}` : `Фонові завдання: ${tasks.length}`
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button type="button" variant="secondary" size="icon" aria-label={label} className={cn('relative', compact && 'size-10')}>
          <Loader2 aria-hidden="true" className={cn('animate-spin text-primary', compact ? 'size-4' : 'size-4.5')} />
          {tasks.length > 1 && (
            <span className="absolute -top-1 -right-1 flex h-4.5 min-w-4.5 items-center justify-center rounded-full bg-primary px-1 text-2xs font-semibold text-primary-foreground tabular-nums">
              {tasks.length}
            </span>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent side={compact ? 'right' : 'bottom'} align={compact ? 'end' : 'start'} className="flex w-80 flex-col gap-3 p-3">
        <span className="text-xs text-muted-foreground">Фонові завдання</span>
        <ul className="flex flex-col gap-3">
          {tasks.map((task) => (
            <li key={task.id} className="flex flex-col gap-2">
              <span className="flex items-center gap-2 text-sm font-medium">
                <Loader2 aria-hidden="true" className="size-4 shrink-0 animate-spin text-primary" />
                <span className="min-w-0 flex-1 truncate">{task.title}</span>
                <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{Math.round((task.progress ?? 0) * 100)}%</span>
              </span>
              <span
                role="progressbar"
                aria-label={task.title}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round((task.progress ?? 0) * 100)}
                className="block h-1.5 overflow-hidden rounded-full bg-gs-a200"
              >
                <span className="block h-full rounded-full bg-primary transition-[width] duration-300" style={{ width: `${Math.max(2, Math.round((task.progress ?? 0) * 100))}%` }} />
              </span>
              {task.detail && <span className="text-xs text-muted-foreground tabular-nums">{task.detail}</span>}
            </li>
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  )
}
