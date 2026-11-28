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
        "h-7 w-full min-w-0 rounded-md border-0 bg-ob-field px-2 text-sm text-gs-1000 shadow-gs-border transition-shadow outline-none selection:bg-primary selection:text-primary-foreground file:text-foreground selection:bg-primary selection:text-primary-foreground file:inline-flex file:h-7 file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-foreground placeholder:text-gs-700 disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50",
        "hover:shadow-[0_0_0_1px_var(--gs-gray-500)] focus-visible:shadow-gs-input-focus",
        "aria-invalid:shadow-[0_0_0_1px_var(--gs-red-800),0_0_0_4px_color-mix(in_srgb,var(--gs-red-800)_20%,transparent)]",
        className
      )}
      {...props}
    />
  )
}

export { Input }
