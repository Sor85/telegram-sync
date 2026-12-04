import { useEffect, useMemo, useRef, useState, type FormEvent } from "react"
import {
  IconArrowRight,
  IconCheck,
  IconClock,
  IconClockPlay,
  IconEye,
  IconFile,
  IconFlag,
  IconFolder,
  IconHistory,
  IconLink,
  IconMovie,
  IconPhoto,
  IconRotate,
  IconX,
} from "@tabler/icons-react"
import { toast } from "sonner"

import { PanelHeader } from "@/components/panel-header"
import { startNote, StartMessageDialog } from "@/components/start-message-dialog"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { Switch } from "@/components/ui/switch"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { usePageVisible } from "@/hooks/use-page-visible"
import {
  api,
  SAVED_KINDS,
  type SavedKind,
  type SyncItemState,
  type SyncSettings,
  type SyncStatus,
} from "@/lib/api"
import { formatBytes, formatDate } from "@/lib/format"
import { cn } from "@/lib/utils"

const KIND_META: Record<
  SavedKind,
  { label: string; icon: typeof IconMovie; chipActiveClass: string }
> = {
  video: {
    label: "视频",
    icon: IconMovie,
    chipActiveClass:
      "data-[state=on]:border-kind-video/35 data-[state=on]:bg-kind-video/10 data-[state=on]:text-kind-video",
  },
  photo: {
    label: "图片",
    icon: IconPhoto,
    chipActiveClass:
      "data-[state=on]:border-kind-photo/35 data-[state=on]:bg-kind-photo/10 data-[state=on]:text-kind-photo",
  },
  file: {
    label: "文件",
    icon: IconFile,
    chipActiveClass:
      "data-[state=on]:border-kind-file/35 data-[state=on]:bg-kind-file/10 data-[state=on]:text-kind-file",
  },
  link: {
    label: "链接",
    icon: IconLink,
    chipActiveClass:
      "data-[state=on]:border-kind-link/35 data-[state=on]:bg-kind-link/10 data-[state=on]:text-kind-link",
  },
}

const STATE_META: Record<
  SyncItemState,
  { label: string; dotClass: string; badgeClass: string }
> = {
  download: {
    label: "待下载",
    dotClass: "bg-primary",
    badgeClass: "bg-primary/12 text-primary border-primary/25",
  },
  existing: {
    label: "本地已存在",
    dotClass: "bg-success",
    badgeClass: "bg-success/12 text-success border-success/25",
  },
  complete: {
    label: "已下载",
    dotClass: "bg-muted-foreground/60",
    badgeClass: "bg-muted text-muted-foreground border-border",
  },
  queued: {
    label: "已在队列",
    dotClass: "bg-warning",
    badgeClass: "bg-warning/14 text-warning border-warning/25",
  },
  skipped: {
    label: "无法处理",
    dotClass: "bg-destructive",
    badgeClass: "bg-destructive/12 text-destructive border-destructive/25",
  },
}

const INTERVAL_PRESETS = [
  { minutes: 15, label: "15 分" },
  { minutes: 30, label: "30 分" },
  { minutes: 60, label: "1 小时" },
  { minutes: 360, label: "6 小时" },
]

export function SyncPanel({
  shown = true,
  onViewQueue,
  onStatusChange,
  onTelegramReset,
}: {
  // The workspace keeps this panel mounted for the nav badge; hidden panels poll slower.
  shown?: boolean
  onViewQueue: () => void
  onStatusChange?: (status: SyncStatus) => void
  onTelegramReset: () => void
}) {
  const [status, setStatus] = useState<SyncStatus | null>(null)
  const [draft, setDraft] = useState<SyncSettings | null>(null)
  const [page, setPage] = useState(1)
  const [stateFilter, setStateFilter] = useState<"all" | SyncItemState>("all")
  const [revision, setRevision] = useState(0)
  const [action, setAction] = useState<"save" | "preview" | "confirm" | "discard" | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [fetchError, setFetchError] = useState<string | null>(null)
  const [pickingStart, setPickingStart] = useState(false)
  const previewRef = useRef<HTMLDivElement>(null)
  const visible = usePageVisible()

  useEffect(() => {
    if (!visible || action) return
    let active = true
    let timer: number
    async function poll() {
      try {
        const data = await api.sync(page)
        if (active) {
          setStatus(data)
          onStatusChange?.(data)
          setFetchError(null)
        }
      } catch (err) {
        if (!active) return
        const apiErr = err as { status?: number; message: string }
        if (apiErr.status === 409) {
          onTelegramReset()
          return
        }
        setFetchError(apiErr.message)
      } finally {
        if (active) timer = window.setTimeout(poll, shown ? 2000 : 10000)
      }
    }
    void poll()
    return () => {
      active = false
      window.clearTimeout(timer)
    }
  }, [visible, shown, action, page, revision, onStatusChange, onTelegramReset])

  const settings = draft ?? status?.settings
  const dirty = Boolean(
    draft &&
      status &&
      (draft.enabled !== status.settings.enabled ||
        draft.interval !== status.settings.interval ||
        draft.directory.trim() !== status.settings.directory ||
        draft.kinds.join() !== status.settings.kinds.join() ||
        draft.start !== status.settings.start)
  )
  const invalid =
    !settings ||
    !Number.isInteger(settings.interval) ||
    settings.interval < 1 ||
    settings.interval > 1440 ||
    settings.kinds.length === 0
  const busy = status?.phase !== "idle"
  const preview = status?.preview
  const totalPages = preview ? Math.ceil(preview.total / preview.page_size) : 0

  const filteredPreviewItems = useMemo(() => {
    if (!preview) return []
    if (stateFilter === "all") return preview.items
    return preview.items.filter((item) => item.state === stateFilter)
  }, [preview, stateFilter])

  function goToPage(next: number) {
    setPage(next)
    // Paging from the bottom of a long list should land on the first row of the new page.
    previewRef.current?.scrollIntoView({ block: "start", behavior: "smooth" })
  }

  async function act(kind: NonNullable<typeof action>, task: () => Promise<void>) {
    setAction(kind)
    setError(null)
    try {
      await task()
    } catch (err) {
      const apiErr = err as { status?: number; message: string }
      if (apiErr.status === 409 && apiErr.message.includes("Telegram")) {
        onTelegramReset()
        return
      }
      setError(apiErr.message)
    } finally {
      setAction(null)
      setRevision((previous) => previous + 1)
    }
  }

  function save(event: FormEvent) {
    event.preventDefault()
    if (!settings || invalid || !dirty) return
    void act("save", async () => {
      const saved = await api.saveSync(settings)
      setStatus((previous) => {
        const next = previous && { ...previous, settings: saved, preview: null, preview_error: null }
        if (next) onStatusChange?.(next)
        return next
      })
      setDraft(null)
      setPage(1)
      setStateFilter("all")
      toast.success("同步设置已保存")
    })
  }

  function requestPreview() {
    void act("preview", async () => {
      await api.previewSync()
      setPage(1)
      setStateFilter("all")
      setStatus((previous) => {
        const next =
          previous && { ...previous, phase: "previewing" as const, preview: null, preview_error: null }
        if (next) onStatusChange?.(next)
        return next
      })
    })
  }

  function cancelPreview() {
    void act("discard", async () => {
      await api.discardSync()
      setStateFilter("all")
      setStatus((previous) => {
        const next =
          previous && { ...previous, phase: "idle" as const, preview: null, preview_error: null }
        if (next) onStatusChange?.(next)
        return next
      })
    })
  }

  function confirmPreview(token: string) {
    void act("confirm", async () => {
      try {
        const last = await api.runSync(token)
        setStatus((previous) => {
          const next = previous && { ...previous, last, last_error: null, preview: null }
          if (next) onStatusChange?.(next)
          return next
        })
        toast.success(`同步已提交：${last.download} 个待下载，${last.existing} 个标记为已下载`)
      } finally {
        setStatus((previous) => previous && { ...previous, preview: null })
      }
    })
  }

  const effectiveDirectory = status ? status.settings.directory || status.default_directory : ""
  const alertMessage =
    error ??
    fetchError ??
    status?.preview_error ??
    (status?.last_error ? `上次定时同步失败：${status.last_error}` : null)

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <PanelHeader
        title="自动同步"
        badges={
          <>
            {status && (
              <Badge
                variant={status.settings.enabled ? "secondary" : "outline"}
                className={cn(
                  "rounded-full font-normal",
                  status.settings.enabled && "border-success/25 bg-success/12 text-success"
                )}
              >
                <span
                  className={cn(
                    "size-1.5 rounded-full",
                    status.settings.enabled ? "bg-success" : "bg-muted-foreground/50"
                  )}
                />
                {status.settings.enabled
                  ? `定时已启用 · 每 ${status.settings.interval} 分钟`
                  : "定时未启用"}
              </Badge>
            )}
            {status?.phase === "previewing" && (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-primary/12 px-2.5 py-0.5 text-xs font-medium text-primary">
                <span className="size-1.5 animate-pulse rounded-full bg-primary" />
                正在扫描预览
              </span>
            )}
            {status?.phase === "syncing" && (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-primary/12 px-2.5 py-0.5 text-xs font-medium text-primary">
                <span className="size-1.5 animate-pulse rounded-full bg-primary" />
                正在同步
              </span>
            )}
          </>
        }
        description="首次扫描全部收藏或从起始消息开始，之后仅处理新增消息。手动同步在预览确认后入队。"
        actions={
          status?.phase === "previewing" ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={!!action}
              onClick={cancelPreview}
            >
              <IconX data-icon="inline-start" />
              取消预览
            </Button>
          ) : (
            <Button
              type="button"
              size="sm"
              disabled={!status || !!action || busy || dirty}
              onClick={requestPreview}
            >
              {action === "preview" ? (
                <Spinner data-icon="inline-start" />
              ) : (
                <IconEye data-icon="inline-start" />
              )}
              {preview ? "重新预览" : "预览同步"}
            </Button>
          )
        }
      />

      <ScrollArea className="min-h-0 flex-1">
        <div className="mx-auto flex w-full max-w-6xl flex-col gap-5 px-4 py-4 sm:px-6 sm:py-5 sm:pr-7">
          {alertMessage && (
            <Alert variant="destructive" className="rounded-xl">
              <AlertDescription>{alertMessage}</AlertDescription>
            </Alert>
          )}

          {!status && !fetchError ? (
            <div className="grid gap-4 lg:grid-cols-[360px_1fr]">
              <Skeleton className="h-[420px] rounded-2xl" />
              <Skeleton className="h-[420px] rounded-2xl" />
            </div>
          ) : (
            <>
              {status && (
                <div className="grid gap-3 md:grid-cols-3" aria-live="polite">
                  <div className="flex flex-col gap-1.5 rounded-2xl bg-card p-4 shadow-[0_1px_2px_rgba(0,0,0,0.03)] ring-1 ring-border/80">
                    <div className="flex items-center gap-2 text-xs text-muted-foreground">
                      <IconClock className="size-3.5 text-primary" />
                      <span>下次定时同步</span>
                    </div>
                    <p className="text-sm font-medium text-foreground tabular-nums">
                      {status.next_run !== null
                        ? formatDate(new Date(status.next_run * 1000))
                        : "未开启定时调度"}
                    </p>
                    {preview && status.next_run !== null && (
                      <p className="text-[11px] text-warning">预览有效期间暂缓定时同步</p>
                    )}
                  </div>

                  <div className="flex flex-col gap-1.5 rounded-2xl bg-card p-4 shadow-[0_1px_2px_rgba(0,0,0,0.03)] ring-1 ring-border/80">
                    <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                      <span className="inline-flex items-center gap-2">
                        <IconHistory className="size-3.5 text-primary" />
                        上次同步
                      </span>
                      {status.last && (
                        <Button
                          type="button"
                          variant="link"
                          size="xs"
                          onClick={onViewQueue}
                          className="h-auto p-0 text-xs"
                        >
                          查看队列
                          <IconArrowRight data-icon="inline-end" />
                        </Button>
                      )}
                    </div>
                    {status.last ? (
                      <>
                        <p className="text-sm font-medium text-foreground tabular-nums">
                          {formatDate(new Date(status.last.time * 1000))}
                        </p>
                        <p className="text-[11px] text-muted-foreground tabular-nums">
                          新入队 {status.last.download} · 标记已下载 {status.last.existing} · 略过{" "}
                          {status.last.complete + status.last.queued + status.last.skipped}
                        </p>
                      </>
                    ) : (
                      <p className="text-sm font-medium text-muted-foreground">尚无同步记录</p>
                    )}
                  </div>

                  <div className="flex flex-col gap-1.5 rounded-2xl bg-card p-4 shadow-[0_1px_2px_rgba(0,0,0,0.03)] ring-1 ring-border/80">
                    <div className="flex items-center gap-2 text-xs text-muted-foreground">
                      <IconFolder className="size-3.5 text-primary" />
                      <span>当前目标目录</span>
                    </div>
                    <p
                      title={effectiveDirectory}
                      className="truncate font-mono text-xs font-medium text-foreground"
                    >
                      {effectiveDirectory}
                    </p>
                    <p className="text-[11px] text-muted-foreground">
                      {status.settings.directory ? "自定义同步目录" : "默认下载目录"}
                    </p>
                  </div>
                </div>
              )}

              <div className="grid items-start gap-5 xl:grid-cols-[368px_1fr]">
                {settings && (
                  <Card className="gap-0 rounded-2xl border-0 bg-card py-0 shadow-[0_1px_2px_rgba(0,0,0,0.03)] ring-1 ring-border/80">
                    <CardHeader className="px-5 pt-5 pb-2">
                      <CardTitle className="flex items-center gap-2 text-sm font-semibold">
                        <IconClockPlay className="size-4 text-primary" />
                        同步策略配置
                      </CardTitle>
                      <CardDescription className="text-xs">
                        配置定时周期、保存路径与同步内容类型，保存后立即生效。
                      </CardDescription>
                    </CardHeader>

                    <form onSubmit={save}>
                      <CardContent className="flex flex-col gap-4 px-5 py-4">
                        <div className="flex items-center justify-between gap-3 rounded-xl bg-muted/40 px-3.5 py-3 ring-1 ring-border/60">
                          <div className="flex flex-col gap-0.5">
                            <label
                              htmlFor="sync-enabled"
                              className="text-sm font-medium text-foreground"
                            >
                              启用定时同步
                            </label>
                            <span className="text-[11px] text-muted-foreground">
                              后台按间隔自动检查收藏夹新增内容
                            </span>
                          </div>
                          <Switch
                            id="sync-enabled"
                            checked={settings.enabled}
                            disabled={!!action}
                            onCheckedChange={(checked) =>
                              setDraft({ ...settings, enabled: checked })
                            }
                          />
                        </div>

                        <FieldGroup className="gap-4">
                          <Field data-disabled={!!action}>
                            <FieldLabel htmlFor="sync-interval">同步间隔（分钟）</FieldLabel>
                            <Input
                              id="sync-interval"
                              type="number"
                              min={1}
                              max={1440}
                              step={1}
                              required
                              disabled={!!action}
                              value={settings.interval || ""}
                              onChange={(event) =>
                                setDraft({ ...settings, interval: Number(event.target.value) })
                              }
                              className="h-9 rounded-xl bg-background/70 font-mono text-sm"
                            />
                            <div className="flex flex-wrap gap-1.5 pt-0.5">
                              {INTERVAL_PRESETS.map((preset) => (
                                <Button
                                  key={preset.minutes}
                                  type="button"
                                  size="xs"
                                  variant={
                                    settings.interval === preset.minutes ? "secondary" : "outline"
                                  }
                                  disabled={!!action}
                                  onClick={() =>
                                    setDraft({ ...settings, interval: preset.minutes })
                                  }
                                  className={cn(
                                    "rounded-full font-normal",
                                    settings.interval === preset.minutes &&
                                      "border-primary/35 bg-primary/10 text-primary"
                                  )}
                                >
                                  {preset.label}
                                </Button>
                              ))}
                            </div>
                          </Field>

                          <Field data-disabled={!!action}>
                            <FieldLabel htmlFor="sync-directory">目标目录</FieldLabel>
                            <Input
                              id="sync-directory"
                              value={settings.directory}
                              disabled={!!action}
                              placeholder={status?.default_directory}
                              spellCheck={false}
                              maxLength={4096}
                              onChange={(event) =>
                                setDraft({ ...settings, directory: event.target.value })
                              }
                              className="h-9 rounded-xl bg-background/70 font-mono text-xs"
                            />
                            <FieldDescription className="text-xs leading-relaxed">
                              留空使用默认下载目录。自定义目录需已存在，容器部署需填写已挂载的容器内绝对路径。
                            </FieldDescription>
                          </Field>

                          <Field data-disabled={!!action} data-invalid={settings.kinds.length === 0}>
                            <FieldLabel id="sync-kinds-label">同步类型</FieldLabel>
                            <ToggleGroup
                              type="multiple"
                              variant="outline"
                              size="sm"
                              className="flex-wrap gap-1.5"
                              aria-labelledby="sync-kinds-label"
                              aria-invalid={settings.kinds.length === 0}
                              value={settings.kinds}
                              disabled={!!action}
                              onValueChange={(value) =>
                                setDraft({
                                  ...settings,
                                  kinds: SAVED_KINDS.filter((kind) => value.includes(kind)),
                                })
                              }
                            >
                              {SAVED_KINDS.map((kind) => {
                                const { label, icon: KindIcon, chipActiveClass } = KIND_META[kind]
                                return (
                                  <ToggleGroupItem
                                    key={kind}
                                    value={kind}
                                    className={cn(
                                      "h-7.5 rounded-full border bg-background/70 px-3 text-xs font-normal text-muted-foreground",
                                      chipActiveClass
                                    )}
                                  >
                                    <KindIcon data-icon="inline-start" />
                                    {label}
                                  </ToggleGroupItem>
                                )
                              })}
                            </ToggleGroup>
                            <FieldDescription className="text-xs leading-relaxed">
                              至少选择一项。链接指向的附件按所选类型处理；只选链接时处理全部类型。
                            </FieldDescription>
                          </Field>

                          <Field data-disabled={!!action}>
                            <FieldLabel id="sync-start-label">起始消息</FieldLabel>
                            <div
                              role="group"
                              aria-labelledby="sync-start-label"
                              className="flex items-center gap-2 rounded-xl bg-background/70 px-3 py-2 ring-1 ring-input"
                            >
                              <IconFlag className="size-4 shrink-0 text-muted-foreground" />
                              <div className="flex min-w-0 flex-1 flex-col">
                                {settings.start ? (
                                  <>
                                    <span className="truncate text-xs font-medium text-foreground">
                                      {settings.start_note || "已选择收藏消息"}
                                    </span>
                                    <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                                      #{settings.start} 及之后
                                    </span>
                                  </>
                                ) : (
                                  <span className="text-xs text-muted-foreground">全部收藏</span>
                                )}
                              </div>
                              {settings.start > 0 && (
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="icon-xs"
                                  aria-label="清除起始消息"
                                  disabled={!!action}
                                  onClick={() => setDraft({ ...settings, start: 0, start_note: "" })}
                                >
                                  <IconX />
                                </Button>
                              )}
                              <Button
                                type="button"
                                variant="outline"
                                size="xs"
                                disabled={!!action}
                                onClick={() => setPickingStart(true)}
                              >
                                {settings.start ? "更换" : "选择"}
                              </Button>
                            </div>
                            <FieldDescription className="text-xs leading-relaxed">
                              只同步所选消息及之后的收藏，更早的消息不处理。已同步的进度不会回退。
                            </FieldDescription>
                          </Field>
                        </FieldGroup>

                        <StartMessageDialog
                          open={pickingStart}
                          kinds={settings.kinds}
                          selected={settings.start}
                          onOpenChange={setPickingStart}
                          onTelegramReset={onTelegramReset}
                          onSelect={(item) => {
                            setDraft({ ...settings, start: item.id, start_note: startNote(item) })
                            setPickingStart(false)
                          }}
                        />

                        {dirty && (
                          <div className="rounded-xl bg-warning/10 px-3 py-2 text-xs text-warning ring-1 ring-warning/20">
                            预览使用已保存的设置。当前更改尚未保存。
                          </div>
                        )}
                      </CardContent>

                      <CardFooter className="flex-wrap justify-end gap-2 border-t border-border/60 bg-muted/25 px-5 py-3.5">
                        {dirty && (
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            disabled={!!action}
                            onClick={() => setDraft(null)}
                          >
                            <IconRotate data-icon="inline-start" />
                            放弃更改
                          </Button>
                        )}
                        <Button
                          type="submit"
                          size="sm"
                          disabled={!!action || !dirty || invalid}
                        >
                          {action === "save" ? (
                            <Spinner data-icon="inline-start" />
                          ) : (
                            <IconCheck data-icon="inline-start" />
                          )}
                          保存同步设置
                        </Button>
                      </CardFooter>
                    </form>
                  </Card>
                )}

                <Card
                  ref={previewRef}
                  className="gap-0 rounded-2xl border-0 bg-card py-0 shadow-[0_1px_2px_rgba(0,0,0,0.03)] ring-1 ring-border/80"
                >
                  {status?.phase === "previewing" ? (
                    <CardContent className="flex min-h-[360px] flex-col items-center justify-center gap-4 px-6 py-12 text-center">
                      <div className="flex size-12 items-center justify-center rounded-2xl bg-primary/10 text-primary">
                        <Spinner className="size-6" />
                      </div>
                      <div className="flex max-w-md flex-col gap-1">
                        <h2 className="text-sm font-semibold text-foreground">正在扫描收藏夹</h2>
                        <p className="text-xs leading-relaxed text-muted-foreground">
                          正在扫描收藏并检查目标目录，尚未创建下载任务。
                        </p>
                      </div>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={!!action}
                        onClick={cancelPreview}
                      >
                        取消预览
                      </Button>
                    </CardContent>
                  ) : status?.phase === "syncing" ? (
                    <CardContent className="flex min-h-[360px] flex-col items-center justify-center gap-4 px-6 py-12 text-center">
                      <div className="flex size-12 items-center justify-center rounded-2xl bg-primary/10 text-primary">
                        <Spinner className="size-6" />
                      </div>
                      <div className="flex max-w-md flex-col gap-1">
                        <h2 className="text-sm font-semibold text-foreground">正在同步收藏</h2>
                        <p className="text-xs leading-relaxed text-muted-foreground">
                          正在将符合条件的条目写入下载队列，完成后可在传输队列查看进度。
                        </p>
                      </div>
                    </CardContent>
                  ) : preview ? (
                    <>
                      <CardHeader className="gap-3 border-b border-border/60 px-5 py-4">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <CardTitle id="sync-preview-title" className="text-sm font-semibold">
                              同步预览
                            </CardTitle>
                            <Badge variant="secondary" className="rounded-full text-[11px] font-normal">
                              {preview.start
                                ? `从 #${preview.start} 开始`
                                : preview.first
                                  ? "全量"
                                  : "增量"}
                            </Badge>
                            <span className="font-mono text-xs text-muted-foreground tabular-nums">
                              共 {preview.total} 项
                            </span>
                          </div>
                          {preview.counts.repeated > 0 && (
                            <Badge variant="outline" className="rounded-full text-[11px] font-normal">
                              重复引用 {preview.counts.repeated}
                            </Badge>
                          )}
                        </div>

                        <p className="break-all font-mono text-[11px] text-muted-foreground">
                          目标目录：{preview.directory}
                        </p>

                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setStateFilter("all")}
                            className={cn(
                              "inline-flex h-7 items-center gap-1.5 rounded-lg px-2.5 text-xs transition-colors",
                              stateFilter === "all"
                                ? "bg-foreground font-medium text-background dark:bg-primary dark:text-primary-foreground"
                                : "bg-muted/60 text-muted-foreground hover:bg-muted hover:text-foreground"
                            )}
                          >
                            <span>全部</span>
                            <span className="font-mono text-[11px] tabular-nums opacity-85">
                              {preview.total}
                            </span>
                          </button>

                          {(Object.keys(STATE_META) as SyncItemState[]).map((state) => {
                            const active = stateFilter === state
                            const meta = STATE_META[state]
                            return (
                              <button
                                key={state}
                                type="button"
                                onClick={() => setStateFilter(active ? "all" : state)}
                                className={cn(
                                  "inline-flex h-7 items-center gap-1.5 rounded-lg px-2.5 text-xs transition-colors",
                                  active
                                    ? "bg-foreground font-medium text-background dark:bg-primary dark:text-primary-foreground"
                                    : "bg-muted/60 text-muted-foreground hover:bg-muted hover:text-foreground"
                                )}
                              >
                                <span
                                  className={cn(
                                    "size-1.5 rounded-full",
                                    active ? "bg-current" : meta.dotClass
                                  )}
                                />
                                <span>{meta.label}</span>
                                <span className="font-mono text-[11px] tabular-nums opacity-85">
                                  {preview.counts[state]}
                                </span>
                              </button>
                            )
                          })}
                        </div>
                      </CardHeader>

                      <CardContent className="p-0">
                        {preview.total === 0 ? (
                          <div className="flex flex-col items-center justify-center gap-1.5 px-6 py-14 text-center">
                            <p className="text-sm font-medium text-foreground">
                              没有符合所选类型的新增条目
                            </p>
                            <p className="text-xs text-muted-foreground">
                              可确认同步以更新游标，或调整左侧同步类型后重新预览。
                            </p>
                          </div>
                        ) : filteredPreviewItems.length === 0 ? (
                          <div className="flex flex-col items-center justify-center gap-2 px-6 py-12 text-center">
                            <p className="text-xs text-muted-foreground">
                              当前页没有「{STATE_META[stateFilter as SyncItemState].label}」状态的条目。
                            </p>
                            <Button
                              type="button"
                              size="xs"
                              variant="outline"
                              onClick={() => setStateFilter("all")}
                            >
                              查看当前页全部条目
                            </Button>
                          </div>
                        ) : (
                          <ul className="divide-y divide-border/60">
                            {filteredPreviewItems.map((item, index) => {
                              const meta = STATE_META[item.state]
                              return (
                                <li
                                  key={`${item.name}-${index}`}
                                  className="flex flex-wrap items-start justify-between gap-3 px-5 py-3 transition-colors hover:bg-muted/25"
                                >
                                  <div className="min-w-0 flex-1 space-y-0.5">
                                    <p className="break-all text-sm font-medium text-foreground">
                                      {item.name}
                                    </p>
                                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
                                      {item.size !== null && (
                                        <span className="font-mono text-[11px] tabular-nums">
                                          {formatBytes(item.size)}
                                        </span>
                                      )}
                                      {item.detail && item.detail !== item.name && (
                                        <span className="break-all">{item.detail}</span>
                                      )}
                                    </div>
                                  </div>
                                  <Badge
                                    variant="outline"
                                    className={cn("shrink-0 rounded-full text-[11px] font-normal", meta.badgeClass)}
                                  >
                                    {meta.label}
                                  </Badge>
                                </li>
                              )
                            })}
                          </ul>
                        )}

                        {totalPages > 1 && (
                          <div className="flex items-center justify-between gap-2 border-t border-border/60 px-5 py-3 text-xs">
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              disabled={page <= 1}
                              onClick={() => goToPage(page - 1)}
                            >
                              上一页
                            </Button>
                            <span className="font-mono text-muted-foreground tabular-nums">
                              第 {page} / {totalPages} 页
                            </span>
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              disabled={page >= totalPages}
                              onClick={() => goToPage(page + 1)}
                            >
                              下一页
                            </Button>
                          </div>
                        )}
                      </CardContent>

                      <CardFooter className="flex flex-wrap items-center justify-between gap-3 border-t border-border/60 bg-muted/25 px-5 py-3.5">
                        <p className="text-[11px] text-muted-foreground">
                          本地文件先按名称和大小匹配；下载后才比对 SHA-256。
                        </p>
                        <div className="flex items-center gap-2">
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={!!action}
                            onClick={cancelPreview}
                          >
                            关闭预览
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            disabled={!!action || dirty}
                            onClick={() => confirmPreview(preview.token)}
                          >
                            {action === "confirm" ? (
                              <Spinner data-icon="inline-start" />
                            ) : (
                              <IconCheck data-icon="inline-start" />
                            )}
                            确认同步
                          </Button>
                        </div>
                      </CardFooter>
                    </>
                  ) : (
                    <CardContent className="flex min-h-[380px] flex-col items-center justify-center gap-5 px-6 py-12 text-center">
                      <div className="flex size-12 items-center justify-center rounded-2xl bg-primary/10 text-primary">
                        <IconEye className="size-6" stroke={1.75} />
                      </div>
                      <div className="flex max-w-md flex-col gap-1.5">
                        <h2 className="text-base font-semibold tracking-tight text-foreground">
                          只读扫描预览，核对后再入队
                        </h2>
                        <p className="text-xs leading-relaxed text-muted-foreground">
                          预览会扫描收藏夹并与目标目录比对，列出待下载、本地已存在与已处理条目，确认前不会创建任何下载任务。
                        </p>
                      </div>

                      <div className="grid w-full max-w-lg gap-2.5 text-left sm:grid-cols-3">
                        {[
                          { step: "01", title: "只读扫描", desc: "首次全量，后续仅增扫新消息" },
                          { step: "02", title: "本地比对", desc: "先按名称与大小匹配本地文件" },
                          { step: "03", title: "确认入队", desc: "下载完成后再校验 SHA-256 去重" },
                        ].map((item) => (
                          <div
                            key={item.step}
                            className="flex flex-col gap-1 rounded-xl bg-muted/40 p-3 ring-1 ring-border/60"
                          >
                            <span className="font-mono text-[10.5px] font-semibold text-primary">
                              {item.step}
                            </span>
                            <span className="text-xs font-medium text-foreground">{item.title}</span>
                            <span className="text-[11px] leading-snug text-muted-foreground">
                              {item.desc}
                            </span>
                          </div>
                        ))}
                      </div>

                      <Button
                        type="button"
                        size="sm"
                        disabled={!status || !!action || busy || dirty}
                        onClick={requestPreview}
                        className="rounded-xl px-4"
                      >
                        <IconEye data-icon="inline-start" />
                        开始预览同步
                      </Button>
                    </CardContent>
                  )}
                </Card>
              </div>
            </>
          )}
        </div>
      </ScrollArea>
    </div>
  )
}
