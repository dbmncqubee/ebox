import { cn } from "@/lib/utils"

function Input({
  className,
  type,
  ...props
}) {
  return (
    <input
      type={type}
      data-slot="input"
      className={cn(
        "h-10 w-full min-w-0 rounded-full border-0 bg-gs-field hover:bg-gs-field-hover px-4 text-sm text-gs-1000 transition-colors outline-none selection:bg-primary selection:text-primary-foreground file:text-foreground selection:bg-primary selection:text-primary-foreground file:inline-flex file:h-7 file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-foreground placeholder:text-gs-700 disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50",
        "focus-visible:bg-gs-field-hover",
        "aria-invalid:bg-destructive/10",
        className
      )}
      {...props}
    />
  )
}

export { Input }
