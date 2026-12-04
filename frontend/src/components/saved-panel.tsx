import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import {
  IconBookmark,
  IconCheck,
  IconDownload,
  IconFile,
  IconLink,
  IconMovie,
  IconPhoto,
  IconRefresh,
  IconSearch,
  IconSquareCheck,
  IconX,
} from "@tabler/icons-react"
import { AnimatePresence, motion } from "motion/react"
import { toast } from "sonner"

import { EnqueueFeedback } from "@/components/enqueue-feedback"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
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
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import {
  api,
  enqueueAll,
  MEDIA_KINDS,
  SAVED_KINDS,
  type EnqueueResult,
  type SavedItem,
  type SavedKind,
} from "@/lib/api"
import { fileExtension, formatBytes, formatDate, shortLink } from "@/lib/format"
import { cn } from "@/lib/utils"

const KINDS_STORAGE_KEY = "telegram-sync:saved-kinds"

const KIND_META: Record<SavedKind, { label: string; icon: typeof IconMovie }> = {
  video: { label: "视频", icon: IconMovie },
  photo: { label: "图片", icon: IconPhoto },
  file: { label: "文件", icon: IconFile },
  link: { label: "链接", icon: IconLink },
}

function readKinds(): SavedKind[] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(KINDS_STORAGE_KEY) ?? "null")
    if (Array.isArray(stored)) {
      const kinds = SAVED_KINDS.filter((kind) => stored.includes(kind))
      if (kinds.length > 0) return kinds
    }
  } catch {
    // Unreadable storage falls back to every kind.
  }
  return SAVED_KINDS
}

export function SavedPanel({
  onEnqueued,
  onTelegramReset,
}: {
  onEnqueued: () => void
  onTelegramReset: () => void
}) {
  const [kinds, setKinds] = useState<SavedKind[]>(readKinds)
  const [items, setItems] = useState<SavedItem[]>([])
  const [nextBefore, setNextBefore] = useState<number | null>(null)
  const [query, setQuery] = useState("")
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [selectedSaved, setSelectedSaved] = useState<Set<number>>(() => new Set())
  const [selectedLinks, setSelectedLinks] = useState<Set<string>>(() => new Set())
  const [submitting, setSubmitting] = useState(false)
  const [quickId, setQuickId] = useState<number | null>(null)
  const [feedback, setFeedback] = useState<EnqueueResult | null>(null)
  const mounted = useRef(true)
  // Only the latest request may update the list, so switching kinds mid-load drops stale pages.
  const requestId = useRef(0)

  const applyPage = useCallback(
    (page: { items: SavedItem[]; next_before: number | null }, append: boolean) => {
      setError(null)
      setItems((prev) => {
        if (!append) return page.items
        const seen = new Set(prev.map((item) => item.id))
        return [...prev, ...page.items.filter((item) => !seen.has(item.id))]
      })
      setNextBefore(page.next_before)
    },
    []
  )

  const loadPage = useCallback(
    async (before: number, append: boolean, pageKinds: SavedKind[]) => {
      const id = ++requestId.current
      if (append) {
        setLoadingMore(true)
      } else {
        setLoading(true)
      }
      setError(null)
      try {
        const page = await api.saved(before, pageKinds)
        if (!mounted.current || id !== requestId.current) return
        applyPage(page, append)
      } catch (err) {
        if (!mounted.current || id !== requestId.current) return
        const apiErr = err as { status?: number; message: string }
        if (apiErr.status === 409) {
          onTelegramReset()
          return
        }
        setError(apiErr.message)
      } finally {
        if (mounted.current && id === requestId.current) {
          setLoading(false)
          setLoadingMore(false)
        }
      }
    },
    [applyPage, onTelegramReset]
  )

  useEffect(() => {
    mounted.current = true
    let active = true
    const id = ++requestId.current
    api
      .saved(0, readKinds())
      .then((page) => {
        if (!active || id !== requestId.current) return
        applyPage(page, false)
      })
      .catch((err) => {
        if (!active || id !== requestId.current) return
        const apiErr = err as { status?: number; message: string }
        if (apiErr.status === 409) {
          onTelegramReset()
          return
        }
        setError(apiErr.message)
      })
      .finally(() => {
        if (active && id === requestId.current) setLoading(false)
      })
    return () => {
      active = false
      mounted.current = false
    }
  }, [applyPage, onTelegramReset])

  const filteredItems = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return items
    return items.filter(
      (item) =>
        (item.filename && item.filename.toLowerCase().includes(q)) ||
        item.caption.toLowerCase().includes(q) ||
        item.links.some((link) => link.toLowerCase().includes(q))
    )
  }, [items, query])

  function toggleSaved(id: number) {
    setSelectedSaved((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  function toggleLink(url: string) {
    setSelectedLinks((prev) => {
      const next = new Set(prev)
      if (next.has(url)) next.delete(url)
      else next.add(url)
      return next
    })
  }

  function changeKinds(value: string[]) {
    const next = SAVED_KINDS.filter((kind) => value.includes(kind))
    if (next.length === 0) return
    setKinds(next)
    try {
      localStorage.setItem(KINDS_STORAGE_KEY, JSON.stringify(next))
    } catch {
      // The choice still applies to this session.
    }
    clearSelection()
    setFeedback(null)
    setItems([])
    setNextBefore(null)
    void loadPage(0, false, next)
  }

  function toggleItem(item: SavedItem) {
    const hasMedia = Boolean(item.kind)
    const mediaChecked = hasMedia && selectedSaved.has(item.id)
    const linksChecked = item.links.length > 0 && item.links.every((url) => selectedLinks.has(url))
    const allChecked = (!hasMedia || mediaChecked) && (item.links.length === 0 || linksChecked)

    if (hasMedia) {
      setSelectedSaved((prev) => {
        const next = new Set(prev)
        if (allChecked) next.delete(item.id)
        else next.add(item.id)
        return next
      })
    }
    if (item.links.length > 0) {
      setSelectedLinks((prev) => {
        const next = new Set(prev)
        for (const url of item.links) {
          if (allChecked) next.delete(url)
          else next.add(url)
        }
        return next
      })
    }
  }

  function isItemFullySelected(item: SavedItem) {
    const hasMedia = Boolean(item.kind)
    const mediaOk = !hasMedia || selectedSaved.has(item.id)
    const linksOk = item.links.length === 0 || item.links.every((url) => selectedLinks.has(url))
    return (hasMedia || item.links.length > 0) && mediaOk && linksOk
  }

  function isItemPartiallySelected(item: SavedItem) {
    if (isItemFullySelected(item)) return false
    const mediaHit = Boolean(item.kind) && selectedSaved.has(item.id)
    const linkHit = item.links.some((url) => selectedLinks.has(url))
    return mediaHit || linkHit
  }

  const visibleMediaIds = filteredItems.filter((item) => item.kind).map((item) => item.id)
  const visibleItemLinks = [...new Set(filteredItems.flatMap((item) => item.links))]
  const totalSelectable = visibleMediaIds.length + visibleItemLinks.length
  const totalSelected = selectedSaved.size + selectedLinks.size
  const isAllVisibleSelected =
    totalSelectable > 0 &&
    visibleMediaIds.every((id) => selectedSaved.has(id)) &&
    visibleItemLinks.every((url) => selectedLinks.has(url))
  // Link targets follow the chosen attachment kinds; a links-only choice takes every kind.
  const selectedMediaKinds = MEDIA_KINDS.filter((kind) => kinds.includes(kind))
  const linkKinds = selectedMediaKinds.length > 0 ? selectedMediaKinds : MEDIA_KINDS
  const kindsLabel = kinds.map((kind) => KIND_META[kind].label).join("、")

  function toggleSelectAll() {
    if (isAllVisibleSelected) {
      setSelectedSaved(new Set())
      setSelectedLinks(new Set())
    } else {
      setSelectedSaved(new Set(visibleMediaIds))
      setSelectedLinks(new Set(visibleItemLinks))
    }
  }

  function clearSelection() {
    setSelectedSaved(new Set())
    setSelectedLinks(new Set())
  }

  async function handleBatchSubmit() {
    if (totalSelected === 0) return
    setSubmitting(true)
    setFeedback(null)
    try {
      const result = await enqueueAll([...selectedSaved], [...selectedLinks], linkKinds)
      setFeedback(result)
      if (result.added > 0) {
        toast.success(`已加入 ${result.added} 个下载任务`)
        onEnqueued()
      } else if (result.duplicates > 0 && result.errors.length === 0) {
        toast.info(`跳过 ${result.duplicates} 个已存在的文件`)
      } else if (result.errors.length > 0) {
        toast.error("部分或全部条目未能加入队列")
      }
      if (result.errors.length === 0) {
        clearSelection()
      }
    } catch (err) {
      const apiErr = err as { status?: number; message: string }
      if (apiErr.status === 409) {
        onTelegramReset()
        return
      }
      toast.error(apiErr.message)
    } finally {
      setSubmitting(false)
    }
  }

  async function handleQuickEnqueue(item: SavedItem) {
    setQuickId(item.id)
    setFeedback(null)
    try {
      const savedIds = item.kind ? [item.id] : []
      const result = await enqueueAll(savedIds, item.links, linkKinds)
      if (result.added > 0) {
        toast.success(`已加入 ${result.added} 个下载任务`)
        onEnqueued()
      } else if (result.duplicates > 0 && result.errors.length === 0) {
        toast.info("该文件已在下载队列中")
      }
      if (result.errors.length > 0) {
        setFeedback(result)
        toast.error(result.errors[0].error)
      }
    } catch (err) {
      const apiErr = err as { status?: number; message: string }
      if (apiErr.status === 409) {
        onTelegramReset()
        return
      }
      toast.error(apiErr.message)
    } finally {
      setQuickId(null)
    }
  }

  return (
    <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b px-6 py-5">
        <div className="flex flex-col gap-0.5">
          <h2 className="text-lg font-semibold tracking-tight text-foreground">收藏夹</h2>
          <p className="text-sm text-muted-foreground">
            按类型浏览 Saved Messages 中的附件和消息链接，已加载 {items.length} 条。
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative w-48 sm:w-56">
            <IconSearch className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="筛选文件名或文案"
              className="h-8 rounded-lg pl-8 text-xs"
            />
          </div>
          {filteredItems.length > 0 && (
            <Button type="button" variant="ghost" size="sm" onClick={toggleSelectAll}>
              <IconSquareCheck data-icon="inline-start" />
              {isAllVisibleSelected ? "取消全选" : "全选"}
            </Button>
          )}
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={loading}
            onClick={() => void loadPage(0, false, kinds)}
          >
            {loading ? <Spinner data-icon="inline-start" /> : <IconRefresh data-icon="inline-start" />}
            刷新
          </Button>
        </div>

        <ToggleGroup
          type="multiple"
          variant="outline"
          size="sm"
          aria-label="获取的类型"
          value={kinds}
          onValueChange={changeKinds}
          className="basis-full flex-wrap"
        >
          {SAVED_KINDS.map((kind) => {
            const { label, icon: KindIcon } = KIND_META[kind]
            return (
              <ToggleGroupItem
                key={kind}
                value={kind}
                aria-label={label}
                className="rounded-full px-3 font-normal data-[state=on]:border-primary/35 data-[state=on]:bg-primary/10 data-[state=on]:text-primary"
              >
                <KindIcon data-icon="inline-start" />
                {label}
              </ToggleGroupItem>
            )
          })}
        </ToggleGroup>
      </div>

      <ScrollArea className="min-h-0 flex-1">
        <div className="mx-auto flex w-full max-w-4xl flex-col gap-4 px-6 py-6 pr-7 pb-24">
          {feedback && <EnqueueFeedback result={feedback} onDismiss={() => setFeedback(null)} />}

          {error && (
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}

          {loading ? (
            <div className="flex flex-col gap-3">
              {Array.from({ length: 5 }).map((_, index) => (
                <div key={index} className="flex items-center gap-4 rounded-2xl bg-card p-4 ring-1 ring-border/60">
                  <Skeleton className="size-4 rounded" />
                  <Skeleton className="size-10 rounded-xl" />
                  <div className="flex flex-1 flex-col gap-2">
                    <Skeleton className="h-4 w-2/5" />
                    <Skeleton className="h-3 w-3/5" />
                  </div>
                </div>
              ))}
            </div>
          ) : filteredItems.length === 0 && !error ? (
            <Empty className="min-h-72 rounded-2xl border border-dashed bg-muted/20">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <IconBookmark />
                </EmptyMedia>
                <EmptyTitle>
                  {query.trim() ? "没有匹配的收藏条目" : "收藏夹里没有可下载的内容"}
                </EmptyTitle>
                <EmptyDescription>
                  {query.trim()
                    ? "清空筛选关键词可恢复完整列表。"
                    : `当前类型：${kindsLabel}。对应内容转发到 Saved Messages 后，刷新即可显示。`}
                </EmptyDescription>
              </EmptyHeader>
              <EmptyContent>
                {query.trim() ? (
                  <Button variant="outline" size="sm" onClick={() => setQuery("")}>
                    清空筛选
                  </Button>
                ) : (
                  <Button variant="outline" size="sm" onClick={() => void loadPage(0, false, kinds)}>
                    <IconRefresh data-icon="inline-start" />
                    重新加载
                  </Button>
                )}
              </EmptyContent>
            </Empty>
          ) : (
            <>
              <div className="flex flex-col overflow-hidden rounded-2xl bg-card ring-1 ring-border/75">
                {filteredItems.map((item, idx) => {
                  const fullySelected = isItemFullySelected(item)
                  const partiallySelected = isItemPartiallySelected(item)
                  const dateLabel = formatDate(new Date(item.date))
                  const KindIcon = KIND_META[item.kind ?? "link"].icon

                  return (
                    <div
                      key={item.id}
                      className={cn(
                        "flex flex-col gap-2.5 px-4 py-3.5 transition-colors",
                        idx > 0 && "border-t border-border/60",
                        fullySelected || partiallySelected
                          ? "bg-primary/[0.045]"
                          : "hover:bg-muted/35"
                      )}
                    >
                      <div className="flex items-start gap-3.5">
                        <Checkbox
                          aria-label={`选择消息 ${item.id}`}
                          checked={fullySelected ? true : partiallySelected ? "indeterminate" : false}
                          onCheckedChange={() => toggleItem(item)}
                          className="mt-2.5"
                        />

                        <div
                          className="flex min-w-0 flex-1 items-start gap-3.5"
                          onClick={() => toggleItem(item)}
                        >
                          <div
                            className={cn(
                              "flex size-10 shrink-0 items-center justify-center rounded-xl",
                              item.kind
                                ? "bg-primary/10 text-primary"
                                : "bg-secondary text-secondary-foreground"
                            )}
                          >
                            <KindIcon className="size-5" stroke={1.75} />
                          </div>

                          <div className="flex min-w-0 flex-1 flex-col gap-1">
                            <span className="truncate text-sm font-medium text-foreground">
                              {item.filename ?? `包含 ${item.links.length} 条消息链接`}
                            </span>

                            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
                              {item.filename && (
                                <span className="font-mono text-[11px]">
                                  {fileExtension(item.filename)}
                                </span>
                              )}
                              {item.size !== null && (
                                <>
                                  <span>·</span>
                                  <span className="tabular-nums">{formatBytes(item.size)}</span>
                                </>
                              )}
                              <span>·</span>
                              <span className="tabular-nums">{dateLabel}</span>
                              <span>·</span>
                              <span className="font-mono tabular-nums">#{item.id}</span>
                            </div>

                            {item.caption && (
                              <p className="line-clamp-2 text-xs leading-relaxed text-muted-foreground">
                                {item.caption}
                              </p>
                            )}
                          </div>
                        </div>

                        <Tooltip>
                          <TooltipTrigger asChild>
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon-sm"
                              aria-label="直接加入下载队列"
                              disabled={quickId === item.id || submitting}
                              onClick={() => void handleQuickEnqueue(item)}
                              className="mt-1 shrink-0 text-muted-foreground hover:text-foreground"
                            >
                              {quickId === item.id ? <Spinner /> : <IconDownload />}
                            </Button>
                          </TooltipTrigger>
                          <TooltipContent>直接加入队列</TooltipContent>
                        </Tooltip>
                      </div>

                      {item.links.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5 pl-[66px]">
                          {item.kind && (
                            <Button
                              type="button"
                              variant={selectedSaved.has(item.id) ? "secondary" : "outline"}
                              size="xs"
                              onClick={() => toggleSaved(item.id)}
                              className={cn(
                                "rounded-full font-normal",
                                selectedSaved.has(item.id) &&
                                  "border-primary/35 bg-primary/10 text-primary"
                              )}
                            >
                              {selectedSaved.has(item.id) ? (
                                <IconCheck data-icon="inline-start" />
                              ) : (
                                <KindIcon data-icon="inline-start" />
                              )}
                              {KIND_META[item.kind].label}附件
                            </Button>
                          )}
                          {item.links.map((url) => {
                            const active = selectedLinks.has(url)
                            return (
                              <Button
                                key={url}
                                type="button"
                                variant={active ? "secondary" : "outline"}
                                size="xs"
                                onClick={() => toggleLink(url)}
                                className={cn(
                                  "max-w-full rounded-full font-mono font-normal",
                                  active && "border-primary/35 bg-primary/10 text-primary"
                                )}
                              >
                                {active ? (
                                  <IconCheck data-icon="inline-start" />
                                ) : (
                                  <IconLink data-icon="inline-start" />
                                )}
                                <span className="max-w-[240px] truncate">{shortLink(url)}</span>
                              </Button>
                            )
                          })}
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>

              {nextBefore !== null && (
                <div className="flex justify-center pt-1">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={loadingMore}
                    onClick={() => void loadPage(nextBefore, true, kinds)}
                  >
                    {loadingMore && <Spinner data-icon="inline-start" />}
                    {loadingMore ? "正在加载" : "加载更早的收藏"}
                  </Button>
                </div>
              )}
            </>
          )}
        </div>
      </ScrollArea>

      <AnimatePresence>
        {totalSelected > 0 && (
          <motion.div
            initial={{ opacity: 0, y: 20, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 20, scale: 0.96 }}
            transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
            className="pointer-events-none absolute inset-x-0 bottom-5 z-20 flex justify-center px-4"
          >
            <div className="pointer-events-auto flex items-center gap-3 rounded-full bg-popover/95 py-2 pr-2.5 pl-4 shadow-xl shadow-foreground/10 ring-1 ring-border backdrop-blur-md">
              <div className="flex items-center gap-2 text-xs">
                <span className="font-semibold text-foreground tabular-nums">
                  已选 {totalSelected} 项
                </span>
                <span className="hidden text-muted-foreground tabular-nums sm:inline">
                  {selectedSaved.size > 0 && `${selectedSaved.size} 个附件`}
                  {selectedSaved.size > 0 && selectedLinks.size > 0 && " · "}
                  {selectedLinks.size > 0 && `${selectedLinks.size} 条链接`}
                </span>
              </div>
              <div className="flex items-center gap-1">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="rounded-full"
                  disabled={submitting}
                  onClick={clearSelection}
                >
                  <IconX data-icon="inline-start" />
                  清空
                </Button>
                <Button
                  type="button"
                  size="sm"
                  className="rounded-full px-4"
                  disabled={submitting}
                  onClick={() => void handleBatchSubmit()}
                >
                  {submitting ? (
                    <Spinner data-icon="inline-start" />
                  ) : (
                    <IconDownload data-icon="inline-start" />
                  )}
                  {submitting ? "正在提交" : "加入队列"}
                </Button>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}
