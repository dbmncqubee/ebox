import { Plus, X } from 'lucide-react'

import { TimeField } from '@/components/time-field'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Hint } from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'
import { toMinutes } from '@/lib/work-hours'

export const nowText = (minutes) => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`

/** Кружок кольору точки. */
export function Dot({ place, className }) {
  return <span aria-hidden="true" className={cn('size-2.5 shrink-0 rounded-full', place?.tone.dot ?? 'bg-gs-900', className)} />
}

/* ───────────── зміни: години й магазин ───────────── */

/** Зміни перетинаються? (нічна — до ранку наступного дня) */
export function overlaps(shifts) {
  const spans = shifts.map((s) => {
    const a = toMinutes(s.from)
    let b = toMinutes(s.to)
    if (b <= a) b += 1440
    return [a, b]
  })
  return spans.some((x, i) => spans.some((y, j) => i < j && x[0] < y[1] && y[0] < x[1]))
}

export function shiftsError(shifts) {
  if (shifts.some((s) => !s.at)) return 'Оберіть магазин чи склад для кожної зміни'
  if (shifts.some((s) => s.from === s.to)) return 'Початок і кінець зміни однакові'
  if (overlaps(shifts)) return 'Зміни накладаються — одна людина не може бути у двох місцях одночасно'
  return null
}

/** Одна чи кілька змін дня: «Години» → «Де» (коли точок кілька) → «Ще одна зміна». */
export function ShiftsFields({ id, shifts, onChange, mine, places }) {
  const set = (i, patch) => onChange(shifts.map((s, j) => (j === i ? { ...s, ...patch } : s)))
  const add = () => {
    const last = shifts[shifts.length - 1]
    const free = mine.find((p) => !shifts.some((s) => s.at === p.id))?.id ?? last.at
    // наступна зміна — одразу після попередньої, до 3 год (не пізніше 23:00)
    const a = toMinutes(last.to)
    const b = Math.min(a + 180, 23 * 60)
    onChange([...shifts, { at: free, from: nowText(a), to: b > a ? nowText(b) : '23:59' }])
  }
  const many = shifts.length > 1
  // панель дня й телефон — «з» і «до» порівну на всю ширину, як «Де» під ними; у широкому вікні — своєї ширини
  const time = id === 'day' ? 'min-w-0 flex-1' : 'max-sm:min-w-0 max-sm:flex-1'
  return (
    <>
      {shifts.map((s, i) => (
        <div key={i} className="flex flex-col gap-6">
          <div className="flex flex-col gap-2">
            <span className="text-sm font-medium">{many ? `Години · ${i === 0 ? 'спершу' : 'потім'}` : 'Години'}</span>
            <div className="flex items-center gap-3">
              <TimeField id={`${id}-${i}-from`} value={s.from} onChange={(v) => v && set(i, { from: v })} label={`Зміна ${i + 1}: з`} className={time} />
              <span className="text-muted-foreground" aria-hidden="true">
                –
              </span>
              <TimeField id={`${id}-${i}-to`} value={s.to} onChange={(v) => v && set(i, { to: v })} label={`Зміна ${i + 1}: до`} className={time} />
              {many && (
                <Hint label="Прибрати зміну">
                  <Button type="button" variant="ghost" size="icon" aria-label={`Прибрати зміну ${i + 1}`} className="ml-auto" onClick={() => onChange(shifts.filter((_, j) => j !== i))}>
                    <X aria-hidden="true" />
                  </Button>
                </Hint>
              )}
            </div>
          </div>
          {(mine.length > 1 || !mine.some((p) => p.id === s.at)) && (
            <div className="flex flex-col gap-2">
              <span className="text-sm font-medium">Де</span>
              <Select value={s.at} onValueChange={(at) => set(i, { at })}>
                <SelectTrigger className="w-full" aria-label={`Зміна ${i + 1}: де`}>
                  <SelectValue placeholder="Магазин чи склад" />
                </SelectTrigger>
                <SelectContent>
                  {mine.map((p) => (
                    <SelectItem key={p.id} value={p.id}>
                      <Dot place={places.get(p.id)} />
                      {p.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
        </div>
      ))}
      {shifts.length < 3 && (
        <div className="-mt-3 flex justify-end">
          <Button type="button" variant="secondary" onClick={add}>
            <Plus aria-hidden="true" />
            Ще одна зміна
          </Button>
        </div>
      )}
    </>
  )
}
