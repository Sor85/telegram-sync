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
} from "@tabler/icons-react"
import { toast } from "sonner"

import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import { Progress } from "@/components/ui/progress"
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

const KIND_ICONS = { video: IconMovie, photo: IconPhoto, file: IconFile }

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

const STAT_CARDS: {
  key: JobStatus
  label: string
  dotClass: string
  activeRing: string
}[] = [
  {
    key: "downloading",
    label: "下载中",
    dotClass: "bg-primary",
    activeRing: "ring-primary/50 bg-primary/[0.04]",
  },
  {
    key: "queued",
    label: "排队中",
    dotClass: "bg-warning",
    activeRing: "ring-warning/50 bg-warning/[0.05]",
  },
  {
    key: "complete",
    label: "已完成",
    dotClass: "bg-success",
    activeRing: "ring-success/50 bg-success/[0.05]",
  },
  {
    key: "failed",
    label: "失败",
    dotClass: "bg-destructive",
    activeRing: "ring-destructive/45 bg-destructive/[0.04]",
  },
]

export function QueuePanel({
  refreshToken,
  onCountsChange,
  onTelegramReset,
}: {
  refreshToken: number
  onCountsChange?: (counts: Record<JobStatus, number>) => void
  onTelegramReset: () => void
}) {
  const visible = usePageVisible()
  const [jobs, setJobs] = useState<Job[]>([])
  const [counts, setCounts] = useState<Record<JobStatus, number>>(EMPTY_COUNTS)
  const [hasMore, setHasMore] = useState(false)
  const [page, setPage] = useState(1)
  const [filter, setFilter] = useState<FilterKey>("all")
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
  }, [applyFirstPage, onTelegramReset, refreshToken, visible])

  const hasActive = counts.downloading > 0 || counts.queued > 0

  useEffect(() => {
    if (!visible) return
    const delay = hasActive ? 1200 : 5000
    const timer = window.setInterval(() => {
      void fetchFirstPage()
    }, delay)
    return () => window.clearInterval(timer)
  }, [fetchFirstPage, hasActive, visible])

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

  const visibleJobs = useMemo(
    () => (filter === "all" ? jobs : jobs.filter((job) => job.status === filter)),
    [filter, jobs]
  )

  const activeDownloading = useMemo(
    () => visibleJobs.filter((job) => job.status === "downloading"),
    [visibleJobs]
  )
  const otherJobs = useMemo(
    () => visibleJobs.filter((job) => job.status !== "downloading"),
    [visibleJobs]
  )

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b px-6 py-5">
        <div className="flex flex-col gap-0.5">
          <div className="flex items-center gap-2.5">
            <h2 className="text-lg font-semibold tracking-tight text-foreground">下载队列</h2>
            {hasActive && (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-primary/10 px-2.5 py-0.5 text-xs font-medium text-primary">
                <span className="size-1.5 animate-pulse rounded-full bg-primary" />
                正在同步
              </span>
            )}
          </div>
          <p className="text-sm text-muted-foreground">
            共 {totalCount} 条记录，按账号与文件 ID 自动去重。
          </p>
        </div>

        <div className="flex items-center gap-2">
          {filter !== "all" && (
            <Button type="button" variant="ghost" size="sm" onClick={() => setFilter("all")}>
              显示全部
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
        </div>
      </div>

      <ScrollArea className="min-h-0 flex-1">
        <div className="mx-auto flex w-full max-w-4xl flex-col gap-5 px-6 py-6 pr-7">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {STAT_CARDS.map((card) => {
              const value = counts[card.key]
              const active = filter === card.key
              return (
                <button
                  key={card.key}
                  type="button"
                  onClick={() => setFilter((prev) => (prev === card.key ? "all" : card.key))}
                  className={cn(
                    "flex flex-col gap-1.5 rounded-2xl bg-card px-4 py-3.5 text-left ring-1 ring-border/75 transition-all hover:ring-foreground/20",
                    active && card.activeRing
                  )}
                >
                  <div className="flex items-center gap-2 text-xs text-muted-foreground">
                    <span
                      className={cn(
                        "size-2 rounded-full",
                        card.dotClass,
                        card.key === "downloading" && value > 0 && "animate-pulse"
                      )}
                    />
                    <span>{card.label}</span>
                  </div>
                  <span className="text-2xl font-semibold tracking-tight text-foreground tabular-nums">
                    {value}
                  </span>
                </button>
              )
            })}
          </div>

          {error && (
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}

          {loading ? (
            <div className="flex flex-col gap-3">
              {Array.from({ length: 4 }).map((_, index) => (
                <div key={index} className="flex items-center gap-4 rounded-2xl bg-card p-4 ring-1 ring-border/60">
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
            <Empty className="min-h-72 rounded-2xl border border-dashed bg-muted/20">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <IconInbox />
                </EmptyMedia>
                <EmptyTitle>
                  {filter === "all" ? "队列暂无任务" : "当前状态下没有任务"}
                </EmptyTitle>
                <EmptyDescription>
                  {filter === "all"
                    ? "前往左侧「收藏夹」或「链接解析」选择文件并加入队列。"
                    : "点击上方统计卡片取消筛选，可查看全部记录。"}
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : (
            <>
              {activeDownloading.length > 0 && (
                <div className="flex flex-col gap-3">
                  <span className="text-xs font-medium tracking-wide text-muted-foreground">
                    正在传输
                  </span>
                  {activeDownloading.map((job) => {
                    const percent =
                      job.size > 0 ? Math.min(100, Math.round((job.bytes / job.size) * 100)) : 0
                    const speed = speeds[job.id] ?? 0
                    const KindIcon = KIND_ICONS[fileKind(job.filename)]
                    const eta =
                      speed > 0 && job.size > job.bytes
                        ? formatDuration((job.size - job.bytes) / speed)
                        : ""

                    return (
                      <div
                        key={job.id}
                        className="flex flex-col gap-3 rounded-2xl bg-gradient-to-br from-primary/[0.06] via-card to-card p-4 ring-1 ring-primary/30"
                      >
                        <div className="flex items-start justify-between gap-4">
                          <div className="flex min-w-0 items-center gap-3">
                            <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary/12 text-primary">
                              <KindIcon className="size-5" stroke={1.75} />
                            </div>
                            <div className="flex min-w-0 flex-col gap-0.5">
                              <span
                                title={job.filename}
                                className="truncate text-sm font-medium text-foreground"
                              >
                                {job.filename}
                              </span>
                              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
                                <span className="font-mono">{fileExtension(job.filename)}</span>
                                <span>·</span>
                                <span className="inline-flex max-w-[220px] items-center gap-1 truncate">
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

                          <span className="shrink-0 text-lg font-semibold tracking-tight text-primary tabular-nums">
                            {percent}%
                          </span>
                        </div>

                        <Progress value={percent} className="h-1.5" />

                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground tabular-nums">
                          <span>
                            {formatBytes(job.bytes)} / {formatBytes(job.size)}
                          </span>
                          <span className="flex items-center gap-3">
                            {speed > 0 && (
                              <span className="font-medium text-foreground">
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
              )}

              {otherJobs.length > 0 && (
                <div className="flex flex-col gap-2">
                  {activeDownloading.length > 0 && (
                    <span className="mt-1 text-xs font-medium tracking-wide text-muted-foreground">
                      任务列表
                    </span>
                  )}
                  <div className="flex flex-col overflow-hidden rounded-2xl bg-card ring-1 ring-border/75">
                    {otherJobs.map((job, idx) => (
                      <div
                        key={job.id}
                        className={cn(
                          "flex flex-col gap-2 px-4 py-3.5 transition-colors hover:bg-muted/35",
                          idx > 0 && "border-t border-border/60"
                        )}
                      >
                        <div className="flex items-center justify-between gap-4">
                          <div className="flex min-w-0 flex-1 items-center gap-3.5">
                            <div
                              className={cn(
                                "flex size-9 shrink-0 items-center justify-center rounded-xl text-[10px] font-semibold tracking-wider",
                                job.status === "complete" && "bg-success/12 text-success",
                                job.status === "queued" && "bg-muted text-muted-foreground",
                                job.status === "failed" && "bg-destructive/10 text-destructive"
                              )}
                            >
                              {job.status === "complete" && <IconCircleCheck className="size-4" />}
                              {job.status === "queued" && <IconClock className="size-4" />}
                              {job.status === "failed" && <IconAlertCircle className="size-4" />}
                            </div>

                            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                              <span
                                title={job.filename}
                                className="truncate text-sm font-medium text-foreground"
                              >
                                {job.filename}
                              </span>
                              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
                                <span className="font-mono text-[11px]">
                                  {fileExtension(job.filename)}
                                </span>
                                <span>·</span>
                                <span className="tabular-nums">{formatBytes(job.size)}</span>
                                <span>·</span>
                                <span className="inline-flex max-w-[210px] items-center gap-1 truncate">
                                  {job.source === "saved" ? "收藏夹" : shortLink(job.source)}
                                </span>
                                <span>·</span>
                                <span className="tabular-nums">
                                  {formatDate(new Date(job.created * 1000))}
                                </span>
                                {job.status === "complete" && job.result && (
                                  <>
                                    <span>·</span>
                                    <span>{job.result === "existing" ? "本地已存在" : "内容重复，已复用"}</span>
                                  </>
                                )}
                              </div>
                            </div>
                          </div>

                          <div className="flex shrink-0 items-center gap-2">
                            {job.status === "queued" && (
                              <span className="text-xs text-muted-foreground">等待中</span>
                            )}
                            {job.status === "complete" && (
                              <Button asChild variant="outline" size="sm">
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
                          <div className="ml-[50px] rounded-lg bg-destructive/8 px-3 py-1.5 text-xs text-destructive">
                            {job.error}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {hasMore && (
                <div className="flex justify-center pt-1">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={loadingMore}
                    onClick={() => void loadMore()}
                  >
                    {loadingMore && <Spinner data-icon="inline-start" />}
                    {loadingMore ? "正在加载" : "加载更早的记录"}
                  </Button>
                </div>
              )}
            </>
          )}
        </div>
      </ScrollArea>
    </div>
  )
}
