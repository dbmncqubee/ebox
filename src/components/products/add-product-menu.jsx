import { ChevronDown, Layers, Package, Plus, Wine } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'

/**
 * Види товару (рішення власника 2026-11-20): кожен вид — своє вікно, заточене під нього (components/products/product-dialogs.jsx);
 * редагування відкриває те саме вікно з даними товару.
 *   plain    — «Звичайний товар»: один артикул, ціна й залишок;
 *   variants — «Товар з варіантами»: колір, розмір… — кожен варіант зі своїм артикулом, ціною, фото й залишком;
 *   excise   — «Підакцизний товар» (алкоголь, тютюн, пальне — марки, ДПС): поки заглушка, недоступний.
 */
export const PRODUCT_KINDS = [
  { value: 'plain', icon: Package, label: 'Звичайний товар', description: 'Один артикул, одна ціна й залишок' },
  { value: 'variants', icon: Layers, label: 'Товар з варіантами', description: 'Колір, розмір, об’єм — у кожного варіанту свій артикул, ціна, фото й залишок' },
  { value: 'excise', icon: Wine, label: 'Підакцизний товар', description: 'Алкоголь, тютюн, пальне — з акцизними марками', soon: true },
]

/** Вид товару, який уже є: з варіантами (product.variant) чи звичайний. */
export const kindOfProduct = (product) => (product?.variant ? 'variants' : 'plain')

/**
 * «Додати товар ⌄» → список видів: значок · назва · сірий опис під нею; недоступний вид — напівпрозорий, з позначкою «Скоро».
 * Телефон — коротко «Додати» на всю ширину рядка.
 */
export function AddProductMenu({ onPick, className }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" className={className}>
          <Plus aria-hidden="true" />
          <span className="sm:hidden">Додати</span>
          <span className="max-sm:hidden">Додати товар</span>
          <ChevronDown aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-[min(22rem,calc(100vw-2rem))]">
        {PRODUCT_KINDS.map((kind) => {
          const Icon = kind.icon
          return (
            <DropdownMenuItem key={kind.value} disabled={kind.soon} onSelect={() => onPick(kind.value)} className="items-start gap-3 py-2.5">
              <span aria-hidden="true" className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-md bg-(--btn-bg) shadow-(--lift)">
                <Icon className="size-4 text-foreground!" />
              </span>
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="flex items-center gap-2 font-medium">
                  {kind.label}
                  {kind.soon && <span className="rounded-full bg-(--btn-bg) px-2 py-0.5 text-xs font-medium text-muted-foreground shadow-(--lift)">Скоро</span>}
                </span>
                <span className="text-xs text-muted-foreground">{kind.description}</span>
              </span>
            </DropdownMenuItem>
          )
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
