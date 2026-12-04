import type { ReactNode } from "react"

// Shared top bar for every workspace panel; padding tightens on narrow screens.
export function PanelHeader({
  title,
  badges,
  description,
  actions,
  children,
}: {
  title: string
  badges?: ReactNode
  description?: ReactNode
  actions?: ReactNode
  children?: ReactNode
}) {
  return (
    <header className="flex shrink-0 flex-col gap-3.5 border-b border-border/75 bg-card/65 px-4 py-3.5 backdrop-blur-sm sm:px-6 sm:py-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-0.5">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-lg font-semibold tracking-tight text-foreground">{title}</h1>
            {badges}
          </div>
          {description && <p className="text-xs text-muted-foreground">{description}</p>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
      {children}
    </header>
  )
}
