import * as React from "react"

import { useIsMobile } from "@/hooks/use-mobile"
import { TooltipProvider } from "@/components/ui/tooltip"
import { cn } from "@/lib/utils"

/*
 * Каркас оболонки: чи вузький екран (до 1024px) і чи відкрите висувне меню телефона.
 * Саму ліву панель малює components/app/app-menu.jsx; тут — лише спільний стан і обгортки.
 * TooltipProvider — один на всю програму (підказки Hint / Tooltip з’являються одразу).
 */
const SidebarContext = React.createContext(null)

function useSidebar() {
  const context = React.useContext(SidebarContext)
  if (!context) throw new Error("useSidebar must be used within a SidebarProvider.")
  return context
}

function SidebarProvider({ className, children, ...props }) {
  const isMobile = useIsMobile()
  const [openMobile, setOpenMobile] = React.useState(false)
  const value = React.useMemo(() => ({ isMobile, openMobile, setOpenMobile }), [isMobile, openMobile])
  return (
    <SidebarContext.Provider value={value}>
      <TooltipProvider delayDuration={0}>
        <div data-slot="sidebar-wrapper" className={cn("flex min-h-svh w-full", className)} {...props}>
          {children}
        </div>
      </TooltipProvider>
    </SidebarContext.Provider>
  )
}

function SidebarInset({ className, ...props }) {
  return <main data-slot="sidebar-inset" className={cn("relative flex w-full flex-1 flex-col bg-transparent", className)} {...props} />
}

export { SidebarInset, SidebarProvider, useSidebar }
