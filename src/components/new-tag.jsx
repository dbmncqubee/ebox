import { cn } from '@/lib/utils'

/** Мітка «Нове» (акцент, 24px) — «Що нового» ще не відкривали на цьому пристрої: сторінка, меню профілю, шторка «Ще». */
export function NewTag({ className }) {
  return <span className={cn('inline-flex h-6 shrink-0 items-center rounded-full bg-gs-accent px-2.5 text-xs font-semibold text-gs-accent-fg', className)}>Нове</span>
}
