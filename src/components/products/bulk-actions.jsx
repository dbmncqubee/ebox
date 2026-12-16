import { useId, useState } from 'react'
import { FolderTree, Loader2, Printer, Trash2, X } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { groupsOf, groupTree } from '@/lib/discounts'
import { showNotice } from '@/lib/notices'
import { plural, PRODUCT_FORMS } from '@/lib/plural'
import { deleteProducts, setProductsGroup } from '@/lib/products'

// «для 1 товару, для 2 товарів»
const PRODUCT_GEN = ['товару', 'товарів', 'товарів']
const NO_GROUP = '__none'
const WIDE = 'max-sm:flex-1 max-sm:has-[>svg]:px-3'

/**
 * Панель дій над вибраними товарами (галочки в рядках «Товарів»): блок над таблицею —
 * «Вибрано N» → «Група» · «Друк» · «Видалити» («Ціна» прибрано — рішення власника 2026-11-17) (кнопки outline 40px за правилами) → × «Зняти вибір».
 * На телефоні «Вибрано N» і × — першим рядком, дії — рядком нижче на всю ширину.
 */
export function BulkBar({ network, store, ids, rules, onPrint, onClear }) {
  const [open, setOpen] = useState(null) // 'group' | 'price' | 'delete'
  const count = ids.length
  return (
    <div role="region" aria-label="Дії з вибраними товарами" data-keep-frame="" className="surface flex flex-wrap items-center gap-3 rounded-md p-3">
      <span className="max-sm:-order-1 mr-auto text-sm font-medium tabular-nums max-sm:basis-[calc(100%-3.25rem)]">Вибрано {plural(count, PRODUCT_FORMS)}</span>
      {rules.edit && (
        <Button type="button" variant="secondary" className={WIDE} aria-haspopup="dialog" onClick={() => setOpen('group')}>
          <FolderTree aria-hidden="true" />
          Група
        </Button>
      )}
      {rules.labels && (
        <Button type="button" variant="secondary" className={WIDE} aria-haspopup="dialog" onClick={onPrint}>
          <Printer aria-hidden="true" />
          Друк
        </Button>
      )}
      {rules.delete && (
        <Button type="button" variant="danger" className={WIDE} aria-haspopup="dialog" onClick={() => setOpen('delete')}>
          <Trash2 aria-hidden="true" />
          Видалити
        </Button>
      )}
      <Button type="button" variant="secondary" size="icon" className="max-sm:-order-1" aria-label="Зняти вибір" onClick={onClear}>
        <X aria-hidden="true" />
      </Button>

      <GroupDialog network={network} store={store} ids={ids} open={open === 'group'} onOpenChange={(v) => !v && setOpen(null)} onDone={onClear} />
      <ConfirmDialog
        open={open === 'delete'}
        onOpenChange={(v) => !v && setOpen(null)}
        title={`Видалити ${plural(count, PRODUCT_FORMS)}?`}
        description="Товари зникнуть з усіх магазинів і складів. Цю дію не можна скасувати."
        confirmLabel="Видалити"
        onConfirm={async () => {
          await deleteProducts(network.id, store.id, ids)
          showNotice({ title: `Видалено ${plural(count, PRODUCT_FORMS)}` })
          onClear()
        }}
      />
    </div>
  )
}

/** «Група для N товарів» (sm:max-w-md): список груп деревом (і «Без групи») → «Перенести». */
function GroupDialog({ network, store, ids, open, onOpenChange, onDone }) {
  const id = useId()
  const tree = groupTree(groupsOf(network))
  const [value, setValue] = useState(NO_GROUP)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const apply = async () => {
    setBusy(true)
    setError('')
    try {
      await setProductsGroup(network.id, store.id, ids, value === NO_GROUP ? '' : value)
      onOpenChange(false)
      onDone()
    } catch (err) {
      setError(err?.message || 'Не вдалося змінити групу. Спробуйте ще раз.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog open={open} onOpenChange={(v) => !busy && onOpenChange(v)}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Група для {plural(ids.length, PRODUCT_GEN)}</DialogTitle>
        </DialogHeader>
        <div className="flex flex-col gap-2">
          <Label htmlFor={`${id}-group`}>Група</Label>
          <Select value={value} onValueChange={setValue}>
            <SelectTrigger id={`${id}-group`} className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent position="popper">
              <SelectItem value={NO_GROUP}>
                Без групи
              </SelectItem>
              {tree.map((g) => (
                <SelectItem key={g.id} value={g.id}>
                  <span className="truncate in-data-[slot=select-trigger]:hidden" style={{ paddingLeft: `${g.depth}rem` }}>
                    {g.name}
                  </span>
                  <span className="hidden truncate in-data-[slot=select-trigger]:inline">{g.path}</span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        </div>
        <DialogFooter>
          <Button type="button" disabled={busy} onClick={apply}>
            {busy && <Loader2 className="animate-spin" aria-hidden="true" />}
            Перенести
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
