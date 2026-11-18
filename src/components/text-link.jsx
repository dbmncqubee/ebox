import { Link } from 'react-router-dom'
import { cn } from '@/lib/utils'

/** Текстовая ссылка в стиле shadcn/ui с видимым фокусом. */
export function TextLink({ className, ...props }) {
  return (
    <Link
      className={cn(
        'rounded-sm font-medium text-foreground underline underline-offset-4 outline-none hover:text-primary/80 focus-visible:ring-2 focus-visible:ring-ring',
        className
      )}
      {...props}
    />
  )
}
