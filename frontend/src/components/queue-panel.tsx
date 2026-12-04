import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import {
  IconAlertCircle,
  IconBookmark,
  IconCircleCheck,
  IconClock,
  IconDownload,
  IconFile,
  IconInbox,
  IconLink,
  IconMovie,
  IconPhoto,
  IconRefresh,
  IconRotateClockwise,
  IconSearch,
  IconX,
} from "@tabler/icons-react"
import { toast } from "sonner"

import type { ViewKey } from "@/components/workspace"
import { PanelHeader } from "@/components/panel-header"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import { Input } from "@/components/ui/input"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { usePageVisible } from "@/hooks/use-page-visible"
import { api, type Job, type JobStatus } from "@/lib/api"
import {
  fileExtension,
  fileKind,
  formatBytes,
  formatDate,
  formatDuration,
  shortLink,
} from "@/lib/format"
import { cn } from "@/lib/utils"

const KIND_STYLES = {
  video: { icon: IconMovie, tile: "bg-kind-video/12 text-kind-video" },
  photo: { icon: IconPhoto, tile: "bg-kind-photo/12 text-kind-photo" },
  file: { icon: IconFile, tile: "bg-kind-file/12 text-kind-file" },
}

type FilterKey = "all" | JobStatus

type SpeedSample = {
  bytes: number
  time: number
  rate: number
}

const EMPTY_COUNTS: Record<JobStatus, number> = {
  queued: 0,
  downloading: 0,
  complete: 0,
  failed: 0,
}

const FILTER_TABS: {
  key: FilterKey
  label: string
  dotClass?: string
  barClass?: string
}[] = [
  { key: "all", label: "全部" },
  { key: "downloading", label: "下载中", dotClass: "bg-primary", barClass: "bg-primary" },
  { key: "queued", label: "排队中", dotClass: "bg-warning", barClass: "bg-warning" },
  { key: "complete", label: "已完成", dotClass: "bg-success", barClass: "bg-success" },
  { key: "failed", label: "失败", dotClass: "bg-destructive", barClass: "bg-destructive" },
]

export function QueuePanel({
  shown = true,
  refreshToken,
  onCountsChange,
  onTelegramReset,
  onNavigate,
}: {
  // The workspace keeps this panel mounted for the nav badge; hidden panels poll slower.
  shown?: boolean
  refreshToken: number
  onCountsChange?: (counts: Record<JobStatus, number>) => void
  onTelegramReset: () => void
  onNavigate?: (view: ViewKey) => void
}) {
  const visible = usePageVisible()
  const [jobs, setJobs] = useState<Job[]>([])
  const [counts, setCounts] = useState<Record<JobStatus, number>>(EMPTY_COUNTS)
  const [hasMore, setHasMore] = useState(false)
  const [page, setPage] = useState(1)
  const [filter, setFilter] = useState<FilterKey>("all")
  const [query, setQuery] = useState("")
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [retryingId, setRetryingId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [speeds, setSpeeds] = useState<Record<string, number>>({})

  const samplesRef = useRef<Map<string, SpeedSample>>(new Map())
  const mounted = useRef(true)
  const inFlight = useRef(false)

  const updateSpeeds = useCallback((items: Job[]) => {
    const now = Date.now()
    const samples = samplesRef.current
    const activeIds = new Set<string>()
    const nextSpeeds: Record<string, number> = {}

    for (const job of items) {
      if (job.status !== "downloading") continue
      activeIds.add(job.id)
      const prev = samples.get(job.id)
      if (!prev) {
        samples.set(job.id, { bytes: job.bytes, time: now, rate: 0 })
        continue
      }
      const dt = (now - prev.time) / 1000
      const db = job.bytes - prev.bytes
      if (dt >= 0.4 && db > 0) {
        const instant = db / dt
        const smoothed = prev.rate > 0 ? prev.rate * 0.55 + instant * 0.45 : instant
        samples.set(job.id, { bytes: job.bytes, time: now, rate: smoothed })
        nextSpeeds[job.id] = smoothed
      } else if (dt > 8 && db === 0) {
        samples.set(job.id, { bytes: job.bytes, time: now, rate: 0 })
      } else if (prev.rate > 0) {
        nextSpeeds[job.id] = prev.rate
      }
    }

    for (const id of [...samples.keys()]) {
      if (!activeIds.has(id)) samples.delete(id)
    }
    setSpeeds(nextSpeeds)
  }, [])

  const applyFirstPage = useCallback(
    (res: { items: Job[]; has_more: boolean; counts: Record<JobStatus, number> }) => {
      setCounts(res.counts)
      onCountsChange?.(res.counts)
      setError(null)
      setJobs((prev) => {
        if (page <= 1) return res.items
        const freshById = new Map(res.items.map((item) => [item.id, item]))
        const tail = prev.filter((item) => !freshById.has(item.id))
        return [...res.items, ...tail]
      })
      if (page <= 1) {
        setHasMore(res.has_more)
      }
      updateSpeeds(res.items)
    },
    [onCountsChange, page, updateSpeeds]
  )

  const fetchFirstPage = useCallback(async () => {
    if (inFlight.current) return
    inFlight.current = true
    try {
      const res = await api.jobs(1)
      if (!mounted.current) return
      applyFirstPage(res)
    } catch (err) {
      if (!mounted.current) return
      const apiErr = err as { status?: number; message: string }
      if (apiErr.status === 409) {
        onTelegramReset()
        return
      }
      setError(apiErr.message)
    } finally {
      inFlight.current = false
      if (mounted.current) {
        setLoading(false)
        setRefreshing(false)
      }
    }
  }, [applyFirstPage, onTelegramReset])

  const handleManualRefresh = useCallback(() => {
    setRefreshing(true)
    void fetchFirstPage()
  }, [fetchFirstPage])

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  useEffect(() => {
    if (!visible) return
    let active = true
    if (inFlight.current) return
    inFlight.current = true
    api
      .jobs(1)
      .then((res) => {
        if (active && mounted.current) applyFirstPage(res)
      })
      .catch((err) => {
        if (!active || !mounted.current) return
        const apiErr = err as { status?: number; message: string }
        if (apiErr.status === 409) {
          onTelegramReset()
          return
        }
        setError(apiErr.message)
      })
      .finally(() => {
        inFlight.current = false
        if (active && mounted.current) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [applyFirstPage, onTelegramReset, refreshToken, shown, visible])

  const hasActive = counts.downloading > 0 || counts.queued > 0

  useEffect(() => {
    if (!visible) return
    const delay = shown ? (hasActive ? 1200 : 5000) : hasActive ? 4000 : 15000
    const timer = window.setInterval(() => {
      void fetchFirstPage()
    }, delay)
    return () => window.clearInterval(timer)
  }, [fetchFirstPage, hasActive, shown, visible])

  async function loadMore() {
    const nextPage = page + 1
    setLoadingMore(true)
    try {
      const res = await api.jobs(nextPage)
      if (!mounted.current) return
      setCounts(res.counts)
      onCountsChange?.(res.counts)
      setJobs((prev) => {
        const seen = new Set(prev.map((item) => item.id))
        return [...prev, ...res.items.filter((item) => !seen.has(item.id))]
      })
      setPage(nextPage)
      setHasMore(res.has_more)
    } catch (err) {
      toast.error((err as Error).message)
    } finally {
      if (mounted.current) setLoadingMore(false)
    }
  }

  async function handleRetry(job: Job) {
    setRetryingId(job.id)
    try {
      await api.retry(job.id)
      toast.success(`已重新加入队列：${job.filename}`)
      await fetchFirstPage()
    } catch (err) {
      const apiErr = err as { status?: number; message: string }
      if (apiErr.status === 409 && apiErr.message.includes("Telegram")) {
        onTelegramReset()
        return
      }
      toast.error(apiErr.message)
    } finally {
      setRetryingId(null)
    }
  }

  const totalCount = counts.queued + counts.downloading + counts.complete + counts.failed
  const aggregateSpeed = useMemo(
    () => Object.values(speeds).reduce((sum, value) => sum + value, 0),
    [speeds]
  )

  const visibleJobs = useMemo(() => {
    const q = query.trim().toLowerCase()
    return jobs.filter((job) => {
      if (filter !== "all" && job.status !== filter) return false
      if (!q) return true
      return (
        job.filename.toLowerCase().includes(q) ||
        job.caption.toLowerCase().includes(q) ||
        job.source.toLowerCase().includes(q)
      )
    })
  }, [filter, jobs, query])

  const activeDownloading = useMemo(
    () => visibleJobs.filter((job) => job.status === "downloading"),
    [visibleJobs]
  )
  const otherJobs = useMemo(
    () => visibleJobs.filter((job) => job.status !== "downloading"),
    [visibleJobs]
  )

  const hasFilterOrQuery = filter !== "all" || query.trim().length > 0
  // Filters only see loaded pages, so matching jobs may still sit in older records.
  const unloadedMatches = filter !== "all" && hasMore && !query.trim() ? counts[filter] : 0
  const filterLabel = FILTER_TABS.find((tab) => tab.key === filter)?.label

  const loadMoreButton = (
    <Button
      type="button"
      variant="outline"
      size="sm"
      className="rounded-xl"
      disabled={loadingMore}
      onClick={() => void loadMore()}
    >
      {loadingMore && <Spinner data-icon="inline-start" />}
      {loadingMore ? "正在加载" : "加载更早的记录"}
    </Button>
  )

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <PanelHeader
        title="传输队列"
        badges={
          hasActive && (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-primary/12 px-2.5 py-0.5 text-xs font-medium text-primary tabular-nums">
              <span className="size-1.5 animate-pulse rounded-full bg-primary" />
              正在同步
              {aggregateSpeed > 0 && ` · ${formatBytes(aggregateSpeed)}/s`}
            </span>
          )
        }
        description={`共 ${totalCount} 条记录，按账号与文件 ID 自动去重。`}
        actions={
          <>
            {onNavigate && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => onNavigate("links")}
                className="text-muted-foreground hover:text-foreground"
              >
                <IconLink data-icon="inline-start" />
                解析链接
              </Button>
            )}
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={refreshing}
              onClick={handleManualRefresh}
            >
              {refreshing ? (
                <Spinner data-icon="inline-start" />
              ) : (
                <IconRefresh data-icon="inline-start" />
              )}
              刷新
            </Button>
          </>
        }
      />

      <ScrollArea className="min-h-0 flex-1">
        <div className="mx-auto flex w-full max-w-5xl flex-col gap-5 px-4 py-4 sm:px-6 sm:py-5 sm:pr-7">
          <section className="overflow-hidden rounded-2xl bg-card shadow-[0_1px_2px_rgba(0,0,0,0.03)] ring-1 ring-border/80">
            {totalCount > 0 && (
              <div className="flex h-1 w-full overflow-hidden bg-muted/60">
                {(["downloading", "queued", "complete", "failed"] as JobStatus[]).map((status) => {
                  const value = counts[status]
                  if (value <= 0) return null
                  const tab = FILTER_TABS.find((item) => item.key === status)
                  return (
                    <div
                      key={status}
                      className={cn("h-full transition-all duration-300", tab?.barClass)}
                      style={{ width: `${(value / totalCount) * 100}%` }}
                    />
                  )
                })}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 p-3.5">
              <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="任务状态筛选">
                {FILTER_TABS.map((tab) => {
                  const count = tab.key === "all" ? totalCount : counts[tab.key]
                  const active = filter === tab.key
                  return (
                    <button
                      key={tab.key}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setFilter(tab.key)}
                      className={cn(
                        "inline-flex h-8 items-center gap-2 rounded-xl px-3 text-xs transition-all outline-none focus-visible:ring-2 focus-visible:ring-ring",
                        active
                          ? "bg-foreground text-background shadow-xs dark:bg-primary dark:text-primary-foreground"
                          : "bg-muted/55 text-muted-foreground hover:bg-muted hover:text-foreground"
                      )}
                    >
                      {tab.dotClass && (
                        <span
                          className={cn(
                            "size-1.5 rounded-full",
                            active ? "bg-current" : tab.dotClass,
                            tab.key === "downloading" && count > 0 && "animate-pulse"
                          )}
                        />
                      )}
                      <span className="font-medium">{tab.label}</span>
                      <span
                        className={cn(
                          "font-mono text-[11px] tabular-nums",
                          active ? "opacity-85" : "text-muted-foreground/85"
                        )}
                      >
                        {count}
                      </span>
                    </button>
                  )
                })}
              </div>

              <div className="relative w-full sm:w-56">
                <IconSearch className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="筛选已加载记录"
                  aria-label="筛选已加载记录"
                  className="h-8 rounded-xl bg-background/70 pr-7 pl-8 text-xs"
                />
                {query && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    aria-label="清空搜索"
                    onClick={() => setQuery("")}
                    className="absolute top-1/2 right-1 -translate-y-1/2 text-muted-foreground"
                  >
                    <IconX />
                  </Button>
                )}
              </div>
            </div>
          </section>

          {error && (
            <Alert variant="destructive" className="rounded-xl">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}

          {loading ? (
            <div className="flex flex-col gap-3">
              {Array.from({ length: 4 }).map((_, index) => (
                <div
                  key={index}
                  className="flex items-center gap-4 rounded-2xl bg-card p-4 ring-1 ring-border/70"
                >
                  <Skeleton className="size-10 rounded-xl" />
                  <div className="flex flex-1 flex-col gap-2">
                    <Skeleton className="h-4 w-2/5" />
                    <Skeleton className="h-3 w-3/5" />
                  </div>
                  <Skeleton className="h-8 w-20 rounded-lg" />
                </div>
              ))}
            </div>
          ) : visibleJobs.length === 0 ? (
            <Empty className="min-h-72 rounded-2xl border border-dashed border-border bg-card/60">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <IconInbox />
                </EmptyMedia>
                <EmptyTitle>
                  {unloadedMatches > 0
                    ? `已加载记录中没有「${filterLabel}」任务`
                    : hasFilterOrQuery
                      ? "当前筛选条件下没有任务"
                      : "队列暂无任务"}
                </EmptyTitle>
                <EmptyDescription>
                  {unloadedMatches > 0
                    ? `共有 ${unloadedMatches} 条「${filterLabel}」任务，位于更早的记录中。`
                    : hasFilterOrQuery
                      ? "重置状态筛选或关键词可恢复全部已加载记录。"
                      : "在「收藏夹」勾选附件或前往「链接解析」提交链接即可开始下载。"}
                </EmptyDescription>
              </EmptyHeader>
              <EmptyContent>
                {hasFilterOrQuery ? (
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    {hasMore && loadMoreButton}
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        setFilter("all")
                        setQuery("")
                      }}
                    >
                      显示全部
                    </Button>
                  </div>
                ) : (
                  onNavigate && (
                    <div className="flex flex-wrap items-center justify-center gap-2">
                      <Button type="button" size="sm" onClick={() => onNavigate("saved")}>
                        <IconBookmark data-icon="inline-start" />
                        浏览收藏夹
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => onNavigate("links")}
                      >
                        <IconLink data-icon="inline-start" />
                        解析链接
                      </Button>
                    </div>
                  )
                )}
              </EmptyContent>
            </Empty>
          ) : (
            <>
              {activeDownloading.length > 0 && (
                <section className="flex flex-col gap-3">
                  <div className="flex items-center justify-between px-0.5">
                    <span className="text-[11px] font-medium tracking-[0.06em] text-muted-foreground">
                      正在传输（{activeDownloading.length}）
                    </span>
                    {aggregateSpeed > 0 && (
                      <span className="font-mono text-xs font-medium text-primary tabular-nums">
                        总速率 {formatBytes(aggregateSpeed)}/s
                      </span>
                    )}
                  </div>

                  <div className="grid gap-3 md:grid-cols-2">
                    {activeDownloading.map((job) => {
                      const percent =
                        job.size > 0 ? Math.min(100, Math.round((job.bytes / job.size) * 100)) : 0
                      const speed = speeds[job.id] ?? 0
                      const kindStyle = KIND_STYLES[fileKind(job.filename)]
                      const KindIcon = kindStyle.icon
                      const eta =
                        speed > 0 && job.size > job.bytes
                          ? formatDuration((job.size - job.bytes) / speed)
                          : ""

                      return (
                        <div
                          key={job.id}
                          className="relative flex flex-col gap-3.5 overflow-hidden rounded-2xl bg-gradient-to-br from-primary/[0.06] via-card to-card p-4 shadow-[0_1px_2px_rgba(0,0,0,0.03)] ring-1 ring-primary/30"
                        >
                          <div className="flex items-start justify-between gap-3">
                            <div className="flex min-w-0 items-center gap-3">
                              <div
                                className={cn(
                                  "flex size-10 shrink-0 items-center justify-center rounded-xl",
                                  kindStyle.tile
                                )}
                              >
                                <KindIcon className="size-5" stroke={1.8} />
                              </div>
                              <div className="flex min-w-0 flex-col gap-0.5">
                                <span
                                  title={job.filename}
                                  className="truncate text-sm font-medium text-foreground"
                                >
                                  {job.filename}
                                </span>
                                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
                                  <span className="rounded bg-muted px-1.5 py-px font-mono text-[10.5px] text-foreground/80">
                                    {fileExtension(job.filename)}
                                  </span>
                                  <span className="inline-flex max-w-[200px] items-center gap-1 truncate">
                                    {job.source === "saved" ? (
                                      <>
                                        <IconBookmark className="size-3.5 shrink-0" />
                                        收藏夹
                                      </>
                                    ) : (
                                      <>
                                        <IconLink className="size-3.5 shrink-0" />
                                        <span className="truncate font-mono text-[11px]">
                                          {shortLink(job.source)}
                                        </span>
                                      </>
                                    )}
                                  </span>
                                </div>
                              </div>
                            </div>

                            <span className="shrink-0 font-mono text-lg font-semibold tracking-tight text-primary tabular-nums">
                              {percent}%
                            </span>
                          </div>

                          <div className="relative h-2 w-full overflow-hidden rounded-full bg-primary/12">
                            <div
                              className="relative h-full overflow-hidden rounded-full bg-primary transition-[width] duration-300"
                              style={{ width: `${percent}%` }}
                            >
                              <div className="transfer-sheen absolute inset-y-0 w-1/2 bg-gradient-to-r from-transparent via-white/35 to-transparent" />
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground tabular-nums">
                            <span>
                              {formatBytes(job.bytes)} / {formatBytes(job.size)}
                            </span>
                            <span className="flex items-center gap-2.5">
                              {speed > 0 && (
                                <span className="rounded-md bg-primary/10 px-1.5 py-0.5 font-mono text-[11px] font-medium text-primary">
                                  {formatBytes(speed)}/s
                                </span>
                              )}
                              {eta && <span>剩余约 {eta}</span>}
                            </span>
                          </div>
                        </div>
                      )
                    })}
                  </div>
                </section>
              )}

              {otherJobs.length > 0 && (
                <section className="flex flex-col gap-2.5">
                  <div className="flex items-center justify-between px-0.5">
                    <span className="text-[11px] font-medium tracking-[0.06em] text-muted-foreground">
                      {activeDownloading.length > 0 ? "队列与历史记录" : "任务列表"}
                    </span>
                    <span className="text-[11px] text-muted-foreground tabular-nums">
                      显示 {otherJobs.length} 条
                    </span>
                  </div>

                  <div className="flex flex-col overflow-hidden rounded-2xl bg-card shadow-[0_1px_2px_rgba(0,0,0,0.03)] ring-1 ring-border/80">
                    {otherJobs.map((job, idx) => (
                      <div
                        key={job.id}
                        className={cn(
                          "flex flex-col gap-2 px-4 py-3.5 transition-colors hover:bg-muted/30",
                          idx > 0 && "border-t border-border/60"
                        )}
                      >
                        <div className="flex items-center justify-between gap-4">
                          <div className="flex min-w-0 flex-1 items-center gap-3.5">
                            <div
                              className={cn(
                                "flex size-9 shrink-0 items-center justify-center rounded-xl",
                                job.status === "complete" && "bg-success/12 text-success",
                                job.status === "queued" && "bg-warning/14 text-warning",
                                job.status === "failed" && "bg-destructive/12 text-destructive"
                              )}
                            >
                              {job.status === "complete" && <IconCircleCheck className="size-[18px]" />}
                              {job.status === "queued" && <IconClock className="size-[18px]" />}
                              {job.status === "failed" && <IconAlertCircle className="size-[18px]" />}
                            </div>

                            <div className="flex min-w-0 flex-1 flex-col gap-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <span
                                  title={job.filename}
                                  className="truncate text-sm font-medium text-foreground"
                                >
                                  {job.filename}
                                </span>
                                {job.status === "complete" && job.result && (
                                  <Badge
                                    variant="secondary"
                                    className="h-4.5 rounded-md px-1.5 text-[10.5px] font-normal text-muted-foreground"
                                  >
                                    {job.result === "existing" ? "本地已存在" : "内容重复，已复用"}
                                  </Badge>
                                )}
                              </div>

                              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
                                <span className="rounded bg-muted px-1.5 py-px font-mono text-[10.5px] text-foreground/80">
                                  {fileExtension(job.filename)}
                                </span>
                                <span className="tabular-nums">{formatBytes(job.size)}</span>
                                <span className="opacity-40">·</span>
                                <span className="inline-flex max-w-[220px] items-center gap-1 truncate">
                                  {job.source === "saved" ? (
                                    <>
                                      <IconBookmark className="size-3 shrink-0" />
                                      收藏夹
                                    </>
                                  ) : (
                                    <>
                                      <IconLink className="size-3 shrink-0" />
                                      <span className="truncate font-mono text-[11px]">
                                        {shortLink(job.source)}
                                      </span>
                                    </>
                                  )}
                                </span>
                                <span className="opacity-40">·</span>
                                <span className="tabular-nums">
                                  {formatDate(new Date(job.created * 1000))}
                                </span>
                              </div>
                            </div>
                          </div>

                          <div className="flex shrink-0 items-center gap-2">
                            {job.status === "queued" && (
                              <Badge variant="outline" className="font-normal text-muted-foreground">
                                等待中
                              </Badge>
                            )}
                            {job.status === "complete" && (
                              <Button asChild variant="outline" size="sm" className="rounded-lg">
                                <a href={api.fileUrl(job.id)} download={job.filename}>
                                  <IconDownload data-icon="inline-start" />
                                  下载
                                </a>
                              </Button>
                            )}
                            {job.status === "failed" && (
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                className="rounded-lg"
                                disabled={retryingId === job.id}
                                onClick={() => void handleRetry(job)}
                              >
                                {retryingId === job.id ? (
                                  <Spinner data-icon="inline-start" />
                                ) : (
                                  <IconRotateClockwise data-icon="inline-start" />
                                )}
                                重试
                              </Button>
                            )}
                          </div>
                        </div>

                        {job.caption && (
                          <p className="line-clamp-1 pl-[50px] text-xs text-muted-foreground">
                            {job.caption}
                          </p>
                        )}

                        {job.status === "failed" && job.error && (
                          <div className="ml-[50px] rounded-xl bg-destructive/8 px-3 py-2 text-xs text-destructive ring-1 ring-destructive/15">
                            {job.error}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </section>
              )}

              {hasMore && <div className="flex justify-center pt-1 pb-2">{loadMoreButton}</div>}
            </>
          )}
        </div>
      </ScrollArea>
    </div>
  )
}
