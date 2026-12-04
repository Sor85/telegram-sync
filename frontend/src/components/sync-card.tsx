import { useEffect, useState, type FormEvent } from "react"
import { IconCheck, IconClockPlay, IconEye } from "@tabler/icons-react"
import { toast } from "sonner"

import { Alert, AlertDescription } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card"
import { Checkbox } from "@/components/ui/checkbox"
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Separator } from "@/components/ui/separator"
import { Spinner } from "@/components/ui/spinner"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { usePageVisible } from "@/hooks/use-page-visible"
import { api, SAVED_KINDS, type SavedKind, type SyncItemState, type SyncSettings, type SyncStatus } from "@/lib/api"
import { formatBytes, formatDate } from "@/lib/format"

const KIND_LABELS: Record<SavedKind, string> = { video: "视频", photo: "图片", file: "文件", link: "链接" }
const STATES: Record<SyncItemState, string> = {
  download: "待下载", existing: "本地已存在", complete: "已下载", queued: "已在队列", skipped: "无法处理",
}

export function SyncCard({ onViewQueue }: { onViewQueue: () => void }) {
  const [status, setStatus] = useState<SyncStatus | null>(null)
  const [draft, setDraft] = useState<SyncSettings | null>(null)
  const [page, setPage] = useState(1)
  const [revision, setRevision] = useState(0)
  const [action, setAction] = useState<"save" | "preview" | "confirm" | "discard" | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [fetchError, setFetchError] = useState<string | null>(null)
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
          setFetchError(null)
        }
      } catch (err) {
        if (active) setFetchError((err as Error).message)
      } finally {
        if (active) timer = window.setTimeout(poll, 2000)
      }
    }
    void poll()
    return () => {
      active = false
      window.clearTimeout(timer)
    }
  }, [visible, action, page, revision])

  const settings = draft ?? status?.settings
  const dirty = Boolean(draft && status && (
    draft.enabled !== status.settings.enabled || draft.interval !== status.settings.interval ||
    draft.directory.trim() !== status.settings.directory || draft.kinds.join() !== status.settings.kinds.join()
  ))
  const invalid = !settings || !Number.isInteger(settings.interval) || settings.interval < 1 ||
    settings.interval > 1440 || settings.kinds.length === 0
  const busy = status?.phase !== "idle"
  const preview = status?.preview
  const totalPages = preview ? Math.ceil(preview.total / preview.page_size) : 0

  async function act(kind: NonNullable<typeof action>, task: () => Promise<void>) {
    setAction(kind)
    setError(null)
    try {
      await task()
    } catch (err) {
      setError((err as Error).message)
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
      setStatus((previous) => previous && { ...previous, settings: saved, preview: null, preview_error: null })
      setDraft(null)
      setPage(1)
      toast.success("同步设置已保存")
    })
  }

  function requestPreview() {
    void act("preview", async () => {
      await api.previewSync()
      setPage(1)
      setStatus((previous) => previous && { ...previous, phase: "previewing", preview: null, preview_error: null })
    })
  }

  function cancelPreview() {
    void act("discard", async () => {
      await api.discardSync()
      setStatus((previous) => previous && { ...previous, phase: "idle", preview: null, preview_error: null })
    })
  }

  function confirmPreview(token: string) {
    void act("confirm", async () => {
      try {
        const last = await api.runSync(token)
        setStatus((previous) => previous && { ...previous, last, last_error: null })
        toast.success(`同步已提交：${last.download} 个待下载，${last.existing} 个标记为已下载`)
      } finally {
        setStatus((previous) => previous && { ...previous, preview: null })
      }
    })
  }

  return (
    <Card className="rounded-2xl text-sm leading-normal shadow-none ring-1 ring-border/75">
      <CardHeader>
        <div className="flex items-center justify-between gap-3">
          <CardTitle className="flex items-center gap-2"><IconClockPlay aria-hidden="true" />收藏夹同步</CardTitle>
          {status && <Badge variant={status.settings.enabled ? "secondary" : "outline"}>
            {status.settings.enabled ? "定时已启用" : "定时未启用"}
          </Badge>}
        </div>
        <CardDescription>首次扫描全部收藏，之后仅处理新增消息。手动同步在预览确认后入队。</CardDescription>
      </CardHeader>
      {settings && (
        <form onSubmit={save}>
          <CardContent className="pb-4">
            <FieldGroup>
              <Field orientation="horizontal" data-disabled={!!action}>
                <Checkbox id="sync-enabled" checked={settings.enabled} disabled={!!action}
                  onCheckedChange={(value) => setDraft({ ...settings, enabled: value === true })} />
                <FieldLabel htmlFor="sync-enabled">启用定时同步</FieldLabel>
              </Field>
              <Field data-disabled={!!action}>
                <FieldLabel htmlFor="sync-interval">同步间隔（分钟）</FieldLabel>
                <Input id="sync-interval" type="number" min={1} max={1440} step={1} required
                  disabled={!!action} value={settings.interval || ""}
                  onChange={(event) => setDraft({ ...settings, interval: Number(event.target.value) })} />
              </Field>
              <Field data-disabled={!!action}>
                <FieldLabel htmlFor="sync-directory">目标目录</FieldLabel>
                <Input id="sync-directory" value={settings.directory} disabled={!!action}
                  placeholder={status?.default_directory} spellCheck={false} maxLength={4096}
                  onChange={(event) => setDraft({ ...settings, directory: event.target.value })} />
                <FieldDescription>留空使用默认下载目录。自定义目录需已存在，容器部署需填写已挂载的容器内绝对路径。</FieldDescription>
              </Field>
              <Field data-disabled={!!action} data-invalid={settings.kinds.length === 0}>
                <FieldLabel id="sync-kinds-label">同步类型</FieldLabel>
                <ToggleGroup type="multiple" variant="outline" size="sm" className="flex-wrap"
                  aria-labelledby="sync-kinds-label" aria-invalid={settings.kinds.length === 0}
                  value={settings.kinds} disabled={!!action}
                  onValueChange={(value) => setDraft({ ...settings, kinds: SAVED_KINDS.filter((kind) => value.includes(kind)) })}>
                  {SAVED_KINDS.map((kind) => <ToggleGroupItem key={kind} value={kind}>{KIND_LABELS[kind]}</ToggleGroupItem>)}
                </ToggleGroup>
                <FieldDescription>至少选择一项。链接指向的附件按所选类型处理；只选链接时处理全部类型。</FieldDescription>
              </Field>
            </FieldGroup>
          </CardContent>
          <CardFooter className="flex-wrap justify-end gap-2 border-t bg-muted/30 py-3">
            <Button type="submit" size="sm" variant="outline" disabled={!!action || !dirty || invalid}>
              {action === "save" ? <Spinner data-icon="inline-start" /> : <IconCheck data-icon="inline-start" />}
              保存同步设置
            </Button>
            <Button type="button" size="sm" disabled={!!action || busy || dirty} onClick={requestPreview}>
              {action === "preview" || status?.phase === "previewing"
                ? <Spinner data-icon="inline-start" /> : <IconEye data-icon="inline-start" />}
              {preview ? "重新预览" : "预览同步"}
            </Button>
          </CardFooter>
        </form>
      )}
      <CardContent className="flex flex-col gap-3">
        {(error || fetchError || status?.preview_error || status?.last_error) && (
          <Alert variant="destructive">
            <AlertDescription>{error ?? fetchError ?? status?.preview_error ?? `上次定时同步失败：${status?.last_error}`}</AlertDescription>
          </Alert>
        )}
        {!status && !fetchError && <Spinner aria-label="正在加载同步设置" />}
        {dirty && <p className="text-muted-foreground">预览使用已保存的设置。当前更改尚未保存。</p>}
        {status && (
          <div className="flex flex-col gap-1 text-muted-foreground" aria-live="polite">
            {status.phase === "previewing" && (
              <div className="flex flex-wrap items-center gap-2">
                <span>正在扫描收藏并检查目标目录，尚未创建下载任务。</span>
                <Button type="button" size="sm" variant="ghost" disabled={!!action} onClick={cancelPreview}>取消预览</Button>
              </div>
            )}
            {status.phase === "syncing" && <p>正在同步收藏。</p>}
            {status.next_run !== null && <p>下次定时同步：{formatDate(new Date(status.next_run * 1000))}</p>}
            {preview && status.next_run !== null && <p>预览有效期间暂缓定时同步。</p>}
            {status.last ? (
              <p>上次同步：{formatDate(new Date(status.last.time * 1000))}，新入队 {status.last.download} 项，
                标记已下载 {status.last.existing} 项，略过 {status.last.complete + status.last.queued + status.last.skipped} 项。
                <Button type="button" size="sm" variant="link" onClick={onViewQueue}>查看队列</Button>
              </p>
            ) : <p>尚无同步记录。</p>}
          </div>
        )}
        {preview && (
          <section aria-labelledby="sync-preview-title" className="flex flex-col gap-3">
            <Separator />
            <h3 id="sync-preview-title" className="font-semibold">同步预览 · {preview.first ? "全量" : "增量"}</h3>
            <p className="break-all text-muted-foreground">目标目录：{preview.directory}</p>
            <div className="flex flex-wrap gap-2">
              {(Object.keys(STATES) as SyncItemState[]).map((state) => (
                <Badge key={state} variant="outline">{STATES[state]} {preview.counts[state]}</Badge>
              ))}
              {preview.counts.repeated > 0 && <Badge variant="secondary">重复引用 {preview.counts.repeated}</Badge>}
            </div>
            {preview.total > 0 ? (
              <ul className="divide-y rounded-xl border">
                {preview.items.map((item, index) => (
                  <li key={index} className="flex flex-wrap items-start justify-between gap-2 px-3 py-2.5">
                    <div className="min-w-0 flex-1">
                      <p className="break-all font-medium">{item.name}</p>
                      {item.size !== null && <p className="text-xs text-muted-foreground">{formatBytes(item.size)}</p>}
                      {item.detail && item.detail !== item.name && (
                        <p className="break-all text-xs text-muted-foreground">{item.detail}</p>
                      )}
                    </div>
                    <Badge variant={item.state === "skipped" ? "destructive" : "secondary"}>{STATES[item.state]}</Badge>
                  </li>
                ))}
              </ul>
            ) : <p className="text-muted-foreground">没有符合所选类型的新增条目。</p>}
            {totalPages > 1 && (
              <div className="flex items-center justify-between gap-2">
                <Button type="button" variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>上一页</Button>
                <span>{page} / {totalPages}</span>
                <Button type="button" variant="outline" size="sm" disabled={page >= totalPages} onClick={() => setPage(page + 1)}>下一页</Button>
              </div>
            )}
            {preview.total > 0 && <p className="text-muted-foreground">本地文件先按名称和大小匹配；下载后才比对 SHA-256。</p>}
            <div className="flex flex-wrap justify-end gap-2">
              <Button type="button" variant="outline" size="sm" disabled={!!action} onClick={cancelPreview}>关闭预览</Button>
              <Button type="button" size="sm" disabled={!!action || dirty} onClick={() => confirmPreview(preview.token)}>
                {action === "confirm" && <Spinner data-icon="inline-start" />}
                确认同步
              </Button>
            </div>
          </section>
        )}
      </CardContent>
    </Card>
  )
}
