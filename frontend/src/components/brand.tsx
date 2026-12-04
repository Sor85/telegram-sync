import { IconBrandTelegram } from "@tabler/icons-react"

import { cn } from "@/lib/utils"

export function BrandMark({ className }: { className?: string }) {
  return (
    <div
      className={cn(
        "relative flex size-9 shrink-0 items-center justify-center overflow-hidden rounded-[11px] bg-gradient-to-b from-[color-mix(in_oklch,var(--primary),white_18%)] to-primary text-primary-foreground shadow-[0_1px_2px_rgba(0,0,0,0.12),0_6px_18px_-4px_color-mix(in_oklch,var(--primary)_50%,transparent)] ring-1 ring-inset ring-white/25",
        className
      )}
    >
      <IconBrandTelegram className="size-[54%] -translate-x-[0.5px]" stroke={1.85} />
    </div>
  )
}
