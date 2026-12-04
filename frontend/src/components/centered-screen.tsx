import type { ReactNode } from "react"
import { motion } from "motion/react"

import { BrandMark } from "@/components/brand"
import { ThemeToggle } from "@/components/theme-toggle"
import { ScrollArea } from "@/components/ui/scroll-area"

export function CenteredScreen({
  children,
  actions,
}: {
  children: ReactNode
  actions?: ReactNode
}) {
  return (
    <ScrollArea className="h-svh bg-background">
      <div className="relative flex min-h-svh flex-col items-center justify-center overflow-hidden px-5 py-20">
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_75%_50%_at_50%_-12%,color-mix(in_oklch,var(--primary)_14%,transparent),transparent_68%),radial-gradient(circle_at_85%_85%,color-mix(in_oklch,var(--primary)_6%,transparent),transparent_45%)]"
        />
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 opacity-40 [background-image:radial-gradient(color-mix(in_oklch,var(--foreground)_14%,transparent)_1px,transparent_1px)] [background-size:24px_24px] [mask-image:radial-gradient(ellipse_60%_55%_at_50%_40%,black,transparent)]"
        />

        <header className="absolute inset-x-0 top-0 z-10 mx-auto flex w-full max-w-5xl items-center justify-between px-5 py-4 sm:px-8">
          <div className="flex items-center gap-2.5">
            <BrandMark className="size-8 rounded-[9px]" />
            <span className="text-sm font-semibold tracking-tight text-foreground">
              Telegram Sync
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            {actions}
            <ThemeToggle />
          </div>
        </header>

        <motion.div
          initial={{ opacity: 0, y: 14 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.32, ease: [0.22, 1, 0.36, 1] }}
          className="relative z-10 w-full max-w-[440px]"
        >
          {children}
        </motion.div>
      </div>
    </ScrollArea>
  )
}
