import { useCallback, useState } from "react"
import {
  IconBookmark,
  IconDownload,
  IconLink,
  IconLock,
  IconSettings,
} from "@tabler/icons-react"
import { motion } from "motion/react"

import { BrandMark } from "@/components/brand"
import { LinksPanel } from "@/components/links-panel"
import { QueuePanel } from "@/components/queue-panel"
import { SavedPanel } from "@/components/saved-panel"
import { SettingsPanel } from "@/components/settings-panel"
import { ThemeToggle } from "@/components/theme-toggle"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog"
import { Avatar, AvatarBadge, AvatarFallback } from "@/components/ui/avatar"
import { Button } from "@/components/ui/button"
import { Separator } from "@/components/ui/separator"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { useMediaQuery } from "@/hooks/use-media-query"
import type { JobStatus, TelegramStatus } from "@/lib/api"
import { cn } from "@/lib/utils"

type ViewKey = "queue" | "saved" | "links" | "settings"

const PRIMARY_NAV: { key: ViewKey; label: string; icon: typeof IconDownload }[] = [
  { key: "queue", label: "下载队列", icon: IconDownload },
  { key: "saved", label: "收藏夹", icon: IconBookmark },
  { key: "links", label: "链接解析", icon: IconLink },
]

function initials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return "TG"
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase()
  return (parts[0][0] + parts[1][0]).toUpperCase()
}

export function Workspace({
  accountName,
  onLock,
  onTelegramStatus,
  onTelegramReset,
}: {
  accountName: string
  onLock: () => void
  onTelegramStatus: (next: TelegramStatus) => void
  onTelegramReset: () => void
}) {
  const isDesktop = useMediaQuery("(min-width: 1024px)")
  const [view, setView] = useState<ViewKey>("queue")
  const [refreshToken, setRefreshToken] = useState(0)
  const [counts, setCounts] = useState<Record<JobStatus, number>>({
    queued: 0,
    downloading: 0,
    complete: 0,
    failed: 0,
  })

  const handleEnqueued = useCallback(() => {
    setRefreshToken((prev) => prev + 1)
    setView("queue")
  }, [])

  const activeJobs = counts.downloading + counts.queued

  const renderNavItem = (
    item: { key: ViewKey; label: string; icon: typeof IconDownload },
    badge?: number,
    pulsing?: boolean
  ) => {
    const Icon = item.icon
    const active = view === item.key
    return (
      <button
        key={item.key}
        type="button"
        onClick={() => setView(item.key)}
        className={cn(
          "relative flex h-9 w-full items-center justify-between gap-2.5 rounded-xl px-3 text-sm transition-colors",
          active
            ? "font-medium text-sidebar-accent-foreground"
            : "text-muted-foreground hover:bg-sidebar-accent/55 hover:text-sidebar-foreground"
        )}
      >
        {active && (
          <motion.span
            layoutId="sidebar-active"
            transition={{ type: "spring", stiffness: 460, damping: 36 }}
            className="absolute inset-0 rounded-xl bg-background shadow-xs ring-1 ring-border/75 dark:bg-sidebar-accent"
          />
        )}
        <span className="relative z-10 flex items-center gap-2.5">
          <Icon className={cn("size-4", active && "text-primary")} stroke={1.8} />
          <span>{item.label}</span>
        </span>
        {badge !== undefined && badge > 0 && (
          <span
            className={cn(
              "relative z-10 inline-flex h-5 min-w-5 items-center justify-center gap-1 rounded-full px-1.5 text-[11px] font-medium tabular-nums",
              pulsing
                ? "bg-primary/14 text-primary"
                : "bg-muted text-muted-foreground"
            )}
          >
            {pulsing && <span className="size-1.5 animate-pulse rounded-full bg-primary" />}
            {badge}
          </span>
        )}
      </button>
    )
  }

  const lockDialog = (compact = false) => (
    <AlertDialog>
      <Tooltip>
        <TooltipTrigger asChild>
          <AlertDialogTrigger asChild>
            <Button
              variant="ghost"
              size={compact ? "icon-sm" : "icon"}
              aria-label="锁定访问"
              className="text-muted-foreground hover:text-foreground"
            >
              <IconLock />
            </Button>
          </AlertDialogTrigger>
        </TooltipTrigger>
        <TooltipContent>锁定浏览器访问</TooltipContent>
      </Tooltip>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>锁定当前浏览器访问</AlertDialogTitle>
          <AlertDialogDescription>
            锁定只清除当前浏览器的访问 Cookie，不会断开 Telegram 登录状态，也不会停止正在进行的后台下载任务。
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>取消</AlertDialogCancel>
          <AlertDialogAction onClick={onLock}>确认锁定</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )

  const content = (
    <>
      {view === "queue" && (
        <QueuePanel
          refreshToken={refreshToken}
          onCountsChange={setCounts}
          onTelegramReset={onTelegramReset}
        />
      )}
      {view === "saved" && (
        <SavedPanel onEnqueued={handleEnqueued} onTelegramReset={onTelegramReset} />
      )}
      {view === "links" && (
        <LinksPanel onEnqueued={handleEnqueued} onTelegramReset={onTelegramReset} />
      )}
      {view === "settings" && (
        <SettingsPanel
          accountName={accountName}
          onLock={onLock}
          onTelegramStatus={onTelegramStatus}
          onViewQueue={handleEnqueued}
        />
      )}
    </>
  )

  if (isDesktop) {
    return (
      <div className="flex h-svh overflow-hidden bg-sidebar p-2.5 pl-0">
        <aside className="flex w-[236px] shrink-0 flex-col justify-between px-3 py-2">
          <div className="flex flex-col gap-5">
            <div className="flex items-center gap-2.5 px-2 pt-1">
              <BrandMark className="size-8 rounded-[9px]" />
              <div className="flex min-w-0 flex-col">
                <span className="truncate text-sm font-semibold tracking-tight text-foreground">
                  Telegram Sync
                </span>
                <span className="truncate text-[11px] text-muted-foreground">
                  MTProto 同步工作台
                </span>
              </div>
            </div>

            <nav aria-label="主导航" className="flex flex-col gap-1">
              {PRIMARY_NAV.map((item) =>
                renderNavItem(
                  item,
                  item.key === "queue" ? activeJobs : undefined,
                  item.key === "queue" && counts.downloading > 0
                )
              )}
              <Separator className="my-2 opacity-60" />
              {renderNavItem({ key: "settings", label: "设置", icon: IconSettings })}
            </nav>
          </div>

          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2 rounded-xl bg-background/70 p-2 ring-1 ring-border/65 dark:bg-card/55">
              <div className="flex min-w-0 items-center gap-2.5">
                <Avatar size="default">
                  <AvatarFallback className="bg-primary/12 text-xs font-medium text-primary">
                    {initials(accountName)}
                  </AvatarFallback>
                  <AvatarBadge className="bg-success" />
                </Avatar>
                <div className="flex min-w-0 flex-col">
                  <span className="truncate text-xs font-medium text-foreground">
                    {accountName}
                  </span>
                  <span className="truncate text-[11px] text-muted-foreground">已连接</span>
                </div>
              </div>
              <div className="flex shrink-0 items-center">
                <ThemeToggle />
                {lockDialog(true)}
              </div>
            </div>
          </div>
        </aside>

        <main className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl bg-background shadow-[0_1px_2px_rgba(0,0,0,0.04)] ring-1 ring-border/80">
          {content}
        </main>
      </div>
    )
  }

  return (
    <div className="flex h-svh flex-col overflow-hidden bg-background">
      <header className="flex h-13 shrink-0 items-center justify-between gap-3 border-b bg-background/90 px-4 backdrop-blur-md">
        <div className="flex min-w-0 items-center gap-2.5">
          <BrandMark className="size-7 rounded-lg" />
          <span className="truncate text-sm font-semibold tracking-tight">Telegram Sync</span>
        </div>
        <div className="flex items-center gap-0.5">
          <ThemeToggle />
          {lockDialog(true)}
        </div>
      </header>

      <main className="flex min-h-0 flex-1 flex-col overflow-hidden">{content}</main>

      <nav
        aria-label="底部导航"
        className="grid shrink-0 grid-cols-4 border-t bg-background/95 px-2 py-1.5 backdrop-blur-md"
      >
        {[...PRIMARY_NAV, { key: "settings" as const, label: "设置", icon: IconSettings }].map(
          (item) => {
            const Icon = item.icon
            const active = view === item.key
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => setView(item.key)}
                className={cn(
                  "relative flex flex-col items-center justify-center gap-0.5 rounded-xl py-1.5 text-[11px] transition-colors",
                  active ? "font-medium text-primary" : "text-muted-foreground"
                )}
              >
                <span className="relative">
                  <Icon className="size-5" stroke={active ? 2 : 1.7} />
                  {item.key === "queue" && activeJobs > 0 && (
                    <span className="absolute -top-0.5 -right-1.5 size-2 rounded-full bg-primary" />
                  )}
                </span>
                <span>{item.label}</span>
              </button>
            )
          }
        )}
      </nav>
    </div>
  )
}
