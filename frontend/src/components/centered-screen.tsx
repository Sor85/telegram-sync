import type { ReactNode } from "react"
import { motion } from "motion/react"

import { BrandMark } from "@/components/brand"
import { ThemeToggle } from "@/components/theme-toggle"
import { ScrollArea } from "@/components/ui/scroll-area"
import { cn } from "@/lib/utils"

export function CenteredScreen({
  children,
  actions,
  maxWidthClass = "max-w-[460px]",
  hideBrand = false,
}: {
  children: ReactNode
  actions?: ReactNode
  maxWidthClass?: string
  hideBrand?: boolean
}) {
  return (
    <ScrollArea className="h-svh bg-background text-base leading-normal">
      <div className="relative flex min-h-svh flex-col items-center justify-center overflow-hidden px-5 py-20">
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_78%_52%_at_50%_-14%,color-mix(in_oklch,var(--primary)_13%,transparent),transparent_68%),radial-gradient(circle_at_84%_88%,color-mix(in_oklch,var(--kind-link)_7%,transparent),transparent_44%),radial-gradient(circle_at_14%_82%,color-mix(in_oklch,var(--kind-photo)_6%,transparent),transparent_42%)]"
        />
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 opacity-45 [background-image:radial-gradient(color-mix(in_oklch,var(--foreground)_13%,transparent)_1px,transparent_1px)] [background-size:22px_22px] [mask-image:radial-gradient(ellipse_62%_56%_at_50%_42%,black,transparent)]"
        />

        <header className="absolute inset-x-0 top-0 z-10 mx-auto flex w-full max-w-5xl items-center justify-between px-5 py-4 sm:px-8">
          <div className="flex items-center gap-2.5">
            {!hideBrand && (
              <>
                <BrandMark className="size-8 rounded-[10px]" />
                <div className="flex flex-col">
                  <span className="text-sm font-semibold tracking-tight text-foreground">
                    Telegram Sync
                  </span>
                  <span className="hidden text-[11px] text-muted-foreground sm:block">
                    自托管 MTProto 媒体同步工作台
                  </span>
                </div>
              </>
            )}
          </div>
          <div className="flex items-center gap-1.5">
            {actions}
            <ThemeToggle />
          </div>
        </header>

        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
          className={cn("relative z-10 w-full", maxWidthClass)}
        >
          {children}
        </motion.div>
      </div>
    </ScrollArea>
  )
}
