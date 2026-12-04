import { useCallback, useEffect, useState, type ReactNode } from "react"
import {
  IconBookmark,
  IconClockPlay,
  IconDownload,
  IconLink,
  IconSettings,
} from "@tabler/icons-react"
import { motion, type Variants } from "motion/react"

import { AccountAvatar } from "@/components/account-avatar"
import { BrandMark } from "@/components/brand"
import { LinksPanel } from "@/components/links-panel"
import { QueuePanel } from "@/components/queue-panel"
import { SavedPanel } from "@/components/saved-panel"
import { SettingsPanel } from "@/components/settings-panel"
import { SyncPanel } from "@/components/sync-panel"
import { ThemeToggle } from "@/components/theme-toggle"
import { useMediaQuery } from "@/hooks/use-media-query"
import type { JobStatus, SyncStatus, TelegramStatus } from "@/lib/api"
import { cn } from "@/lib/utils"

export type ViewKey = "queue" | "saved" | "sync" | "links" | "settings"

type SyncNavBadge = {
  enabled: boolean
  phase: SyncStatus["phase"]
}

const WORKSPACE_NAV: {
  key: ViewKey
  label: string
  shortLabel: string
  icon: typeof IconDownload
}[] = [
  { key: "queue", label: "传输队列", shortLabel: "队列", icon: IconDownload },
  { key: "saved", label: "收藏夹", shortLabel: "收藏", icon: IconBookmark },
  { key: "sync", label: "自动同步", shortLabel: "同步", icon: IconClockPlay },
  { key: "links", label: "链接解析", shortLabel: "链接", icon: IconLink },
]

const SYSTEM_NAV: {
  key: ViewKey
  label: string
  shortLabel: string
  icon: typeof IconDownload
}[] = [{ key: "settings", label: "设置", shortLabel: "设置", icon: IconSettings }]

// Hidden panels keep their layout (and scroll offsets) under visibility: hidden.
const PANEL_VARIANTS: Variants = {
  shown: {
    opacity: 1,
    y: 0,
    visibility: "visible",
    transition: { duration: 0.16, ease: [0.22, 1, 0.36, 1] },
  },
  hidden: {
    opacity: 0,
    y: 5,
    transition: { duration: 0 },
    transitionEnd: { visibility: "hidden" },
  },
}

export function Workspace({
  accountName,
  accountAvatar,
  onTelegramStatus,
  onTelegramReset,
}: {
  accountName: string
  accountAvatar?: string
  onTelegramStatus: (next: TelegramStatus) => void
  onTelegramReset: () => void
}) {
  const isDesktop = useMediaQuery("(min-width: 1024px)")
  const [view, setView] = useState<ViewKey>("queue")
  // Panels mount on first visit and then stay mounted, so selections, drafts, filters
  // and scroll positions survive switching. Queue and sync always run for the nav badges.
  const [visited, setVisited] = useState<Set<ViewKey>>(() => new Set(["queue", "sync"]))
  const [refreshToken, setRefreshToken] = useState(0)
  const [counts, setCounts] = useState<Record<JobStatus, number>>({
    queued: 0,
    downloading: 0,
    complete: 0,
    failed: 0,
  })
  const [syncBadge, setSyncBadge] = useState<SyncNavBadge>({
    enabled: false,
    phase: "idle",
  })

  const navigate = useCallback((next: ViewKey) => {
    setView(next)
    setVisited((prev) => (prev.has(next) ? prev : new Set(prev).add(next)))
  }, [])

  const handleSyncStateChange = useCallback((status: SyncStatus) => {
    setSyncBadge((prev) =>
      prev.enabled === status.settings.enabled && prev.phase === status.phase
        ? prev
        : { enabled: status.settings.enabled, phase: status.phase }
    )
  }, [])

  const handleEnqueued = useCallback(() => {
    setRefreshToken((prev) => prev + 1)
    navigate("queue")
  }, [navigate])

  const activeJobs = counts.downloading + counts.queued
  const syncBusy = syncBadge.phase !== "idle"

  useEffect(() => {
    document.title = activeJobs > 0 ? `(${activeJobs}) Telegram Sync` : "Telegram Sync"
    return () => {
      document.title = "Telegram Sync"
    }
  }, [activeJobs])

  const renderDesktopNavItem = (item: (typeof WORKSPACE_NAV)[number]) => {
    const Icon = item.icon
    const active = view === item.key

    return (
      <button
        key={item.key}
        type="button"
        onClick={() => navigate(item.key)}
        aria-current={active ? "page" : undefined}
        className={cn(
          "relative flex h-9 w-full items-center justify-between gap-2.5 rounded-xl px-3 text-[13.5px] transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
          active
            ? "font-medium text-sidebar-accent-foreground"
            : "text-muted-foreground hover:bg-sidebar-accent/60 hover:text-sidebar-foreground"
        )}
      >
        {active && (
          <motion.span
            layoutId="sidebar-active"
            transition={{ type: "spring", stiffness: 500, damping: 38 }}
            className="absolute inset-0 rounded-xl bg-card shadow-[0_1px_2px_rgba(0,0,0,0.05)] ring-1 ring-border/80 dark:bg-sidebar-accent"
          />
        )}
        <span className="relative z-10 flex items-center gap-2.5">
          <Icon className={cn("size-[17px]", active && "text-primary")} stroke={active ? 2 : 1.75} />
          <span>{item.label}</span>
        </span>

        {item.key === "queue" && activeJobs > 0 && (
          <span
            className={cn(
              "relative z-10 inline-flex h-5 min-w-5 items-center justify-center gap-1 rounded-full px-1.5 text-[11px] font-medium tabular-nums",
              counts.downloading > 0
                ? "bg-primary/14 text-primary"
                : "bg-muted text-muted-foreground"
            )}
          >
            {counts.downloading > 0 && (
              <span className="size-1.5 animate-pulse rounded-full bg-primary" />
            )}
            {activeJobs}
          </span>
        )}

        {item.key === "sync" && (syncBusy || syncBadge.enabled) && (
          <span
            className={cn(
              "relative z-10 inline-flex h-5 items-center gap-1 rounded-full px-2 text-[10.5px] font-medium",
              syncBusy
                ? "bg-primary/14 text-primary"
                : "bg-success/12 text-success"
            )}
          >
            <span
              className={cn(
                "size-1.5 rounded-full",
                syncBusy ? "animate-pulse bg-primary" : "bg-success"
              )}
            />
            {syncBadge.phase === "previewing"
              ? "扫描中"
              : syncBadge.phase === "syncing"
                ? "同步中"
                : "定时"}
          </span>
        )}
      </button>
    )
  }

  const panelSlot = (key: ViewKey, panel: ReactNode) => {
    if (!visited.has(key)) return null
    const shown = view === key
    return (
      <motion.div
        key={key}
        initial="hidden"
        animate={shown ? "shown" : "hidden"}
        variants={PANEL_VARIANTS}
        inert={!shown}
        aria-hidden={!shown || undefined}
        className="absolute inset-0 flex min-h-0 flex-col overflow-hidden"
      >
        {panel}
      </motion.div>
    )
  }

  const panelContent = (
    <div className="relative min-h-0 flex-1">
      {panelSlot(
        "queue",
        <QueuePanel
          shown={view === "queue"}
          refreshToken={refreshToken}
          onCountsChange={setCounts}
          onTelegramReset={onTelegramReset}
          onNavigate={navigate}
        />
      )}
      {panelSlot(
        "saved",
        <SavedPanel
          onEnqueued={handleEnqueued}
          onTelegramReset={onTelegramReset}
          onOpenSync={() => navigate("sync")}
        />
      )}
      {panelSlot(
        "sync",
        <SyncPanel
          shown={view === "sync"}
          onViewQueue={handleEnqueued}
          onStatusChange={handleSyncStateChange}
          onTelegramReset={onTelegramReset}
        />
      )}
      {panelSlot(
        "links",
        <LinksPanel
          onEnqueued={handleEnqueued}
          onTelegramReset={onTelegramReset}
          onOpenSettings={() => navigate("settings")}
        />
      )}
      {panelSlot(
        "settings",
        <SettingsPanel
          accountName={accountName}
          accountAvatar={accountAvatar}
          onTelegramStatus={onTelegramStatus}
          onOpenSync={() => navigate("sync")}
        />
      )}
    </div>
  )

  if (isDesktop) {
    return (
      <div className="flex h-svh overflow-hidden bg-sidebar p-2.5 pl-0 text-base leading-normal">
        <aside className="flex w-[248px] shrink-0 flex-col justify-between px-3 py-2">
          <div className="flex flex-col gap-6">
            <div className="flex items-center gap-2.5 px-2 pt-1.5">
              <BrandMark className="size-8 rounded-[10px]" />
              <div className="flex min-w-0 flex-col">
                <span className="truncate text-sm font-semibold tracking-tight text-foreground">
                  Telegram Sync
                </span>
                <span className="truncate text-[11px] text-muted-foreground">
                  MTProto 媒体同步工作台
                </span>
              </div>
            </div>

            <nav aria-label="主导航" className="flex flex-col gap-5">
              <div className="flex flex-col gap-1">
                <span className="px-3 pb-1 text-[11px] font-medium tracking-[0.06em] text-muted-foreground/80">
                  工作区
                </span>
                {WORKSPACE_NAV.map(renderDesktopNavItem)}
              </div>

              <div className="flex flex-col gap-1">
                <span className="px-3 pb-1 text-[11px] font-medium tracking-[0.06em] text-muted-foreground/80">
                  系统
                </span>
                {SYSTEM_NAV.map(renderDesktopNavItem)}
              </div>
            </nav>
          </div>

          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2 rounded-2xl bg-card/80 p-2.5 shadow-[0_1px_2px_rgba(0,0,0,0.03)] ring-1 ring-border/75 dark:bg-card/55">
              <div className="flex min-w-0 items-center gap-2.5">
                <AccountAvatar name={accountName} src={accountAvatar} />
                <div className="flex min-w-0 flex-col">
                  <span className="truncate text-xs font-medium text-foreground">
                    {accountName}
                  </span>
                  <span className="truncate text-[11px] text-muted-foreground">MTProto 已连接</span>
                </div>
              </div>
              <div className="shrink-0">
                <ThemeToggle />
              </div>
            </div>
          </div>
        </aside>

        <main className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl bg-background shadow-[0_1px_2px_rgba(0,0,0,0.03),0_10px_30px_-18px_rgba(15,23,42,0.12)] ring-1 ring-border/80 dark:shadow-[0_16px_40px_-20px_rgba(0,0,0,0.6)]">
          {panelContent}
        </main>
      </div>
    )
  }

  const mobileItems = [...WORKSPACE_NAV, ...SYSTEM_NAV]

  return (
    <div className="flex h-svh flex-col overflow-hidden bg-background text-base leading-normal">
      <header className="flex h-13 shrink-0 items-center justify-between gap-3 border-b border-border/80 bg-card/85 px-4 backdrop-blur-md">
        <div className="flex min-w-0 items-center gap-2.5">
          <BrandMark className="size-7 rounded-lg" />
          <span className="truncate text-sm font-semibold tracking-tight text-foreground">
            Telegram Sync
          </span>
        </div>
        <div className="flex items-center gap-1">
          <AccountAvatar name={accountName} src={accountAvatar} size="sm" className="mr-1" />
          <ThemeToggle />
        </div>
      </header>

      <main className="flex min-h-0 flex-1 flex-col overflow-hidden">{panelContent}</main>

      <nav
        aria-label="底部导航"
        className="grid shrink-0 grid-cols-5 border-t border-border/80 bg-card/92 px-1.5 py-1.5 backdrop-blur-md"
      >
        {mobileItems.map((item) => {
          const Icon = item.icon
          const active = view === item.key
          return (
            <button
              key={item.key}
              type="button"
              onClick={() => navigate(item.key)}
              aria-current={active ? "page" : undefined}
              className={cn(
                "relative flex flex-col items-center justify-center gap-0.5 rounded-xl py-1.5 text-[11px] transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
                active ? "bg-primary/10 font-medium text-primary" : "text-muted-foreground"
              )}
            >
              <span className="relative">
                <Icon className="size-[19px]" stroke={active ? 2.1 : 1.7} />
                {item.key === "queue" && activeJobs > 0 && (
                  <span className="absolute -top-0.5 -right-1.5 size-2 rounded-full bg-primary" />
                )}
                {item.key === "sync" && (syncBusy || syncBadge.enabled) && (
                  <span
                    className={cn(
                      "absolute -top-0.5 -right-1.5 size-2 rounded-full",
                      syncBusy ? "animate-pulse bg-primary" : "bg-success"
                    )}
                  />
                )}
              </span>
              <span>{item.shortLabel}</span>
            </button>
          )
        })}
      </nav>
    </div>
  )
}
