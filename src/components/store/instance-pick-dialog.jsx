import { useState } from 'react'
import { PackageOpen } from 'lucide-react'

import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { EmptyState } from '@/components/empty-state'
import { ScanButton } from '@/components/scan-button'
import { instancesAt, serialFields } from '@/lib/serial-core'

/**
 * Каса: товар з унікальними номерами (lib/serial-core.js) — ЯКИЙ саме екземпляр продаємо. Список екземплярів у залишку ТУТ
 * (номери моноширинним) і пошук за будь-яким номером; ті, що вже в кошику, — не показуємо. Натиснули — екземпляр у кошику.
 */
export function InstancePickDialog({ product, storeId, taken, open, onOpenChange, onPick }) {
  const [query, setQuery] = useState('')
  const [wasOpen, setWasOpen] = useState(open)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) setQuery('')
  }
  if (!product) return null
  const fields = serialFields(product)
  const wanted = query.trim().toLocaleLowerCase('uk')
  const free = instancesAt(product, storeId).filter((x) => !taken.has(x.id))
  const shown = wanted ? free.filter((x) => x.values.some((v) => String(v).toLocaleLowerCase('uk').includes(wanted))) : free
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Який екземпляр?</DialogTitle>
          <DialogDescription>
            {product.name} · у залишку тут {free.length}
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-3">
          {free.length > 5 && (
            <div className="relative">
              <Input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                autoComplete="off"
                spellCheck={false}
                placeholder={`Пошук: ${fields.join(', ')}`}
                aria-label="Пошук екземпляра за номером"
                className="font-mono pointer-coarse:pr-10"
              />
              {/* номер рами / IMEI зі штрихкоду — камерою */}
              <ScanButton onScan={setQuery} />
            </div>
          )}
          {shown.length === 0 ? (
            <EmptyState icon={PackageOpen} title={free.length ? 'Такого номера тут немає' : 'Тут немає жодного екземпляра'} plain />
          ) : (
            <ul aria-label="Екземпляри в залишку" className="-mx-1 flex max-h-96 flex-col gap-1 overflow-y-auto px-1">
              {shown.map((item) => (
                <li key={item.id}>
                  <button
                    type="button"
                    onClick={() => onPick(item)}
                    className="flex w-full flex-col gap-1 rounded-md px-3 py-2 text-left outline-none transition-colors hover:bg-gs-a100 focus-visible:bg-gs-a100 focus-visible:outline-2 focus-visible:outline-gs-blue"
                  >
                    {fields.map((name, i) => (
                      <span key={name} className="flex min-w-0 items-baseline gap-2 text-sm">
                        <span className="shrink-0 text-xs text-muted-foreground">{name}</span>
                        <span className="min-w-0 font-mono break-all">{item.values[i] || '—'}</span>
                      </span>
                    ))}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
