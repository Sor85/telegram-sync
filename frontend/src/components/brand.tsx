import { IconBrandTelegram } from "@tabler/icons-react"

import { cn } from "@/lib/utils"

export function BrandMark({ className }: { className?: string }) {
  return (
    <div
      className={cn(
        "relative flex size-9 shrink-0 items-center justify-center overflow-hidden rounded-[11px] bg-gradient-to-b from-[color-mix(in_oklch,var(--primary),white_20%)] via-primary to-[color-mix(in_oklch,var(--primary),black_12%)] text-primary-foreground shadow-[0_1px_2px_rgba(0,0,0,0.14),0_8px_20px_-6px_color-mix(in_oklch,var(--primary)_55%,transparent)] ring-1 ring-inset ring-white/25",
        className
      )}
    >
      <span
        aria-hidden
        className="pointer-events-none absolute inset-x-0 top-0 h-1/2 bg-gradient-to-b from-white/22 to-transparent"
      />
      <IconBrandTelegram className="relative size-[54%] -translate-x-[0.5px]" stroke={1.9} />
    </div>
  )
}
