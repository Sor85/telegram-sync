import { useMemo, useState, type FormEvent, type KeyboardEvent } from "react"
import {
  IconBan,
  IconCheck,
  IconDownload,
  IconLink,
  IconTrash,
  IconX,
} from "@tabler/icons-react"
import { toast } from "sonner"

import { EnqueueFeedback } from "@/components/enqueue-feedback"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Spinner } from "@/components/ui/spinner"
import { Textarea } from "@/components/ui/textarea"
import { enqueueAll, type EnqueueResult } from "@/lib/api"
import { extractLinks, shortLink } from "@/lib/format"
import { cn } from "@/lib/utils"

export function LinksPanel({
  onEnqueued,
  onTelegramReset,
}: {
  onEnqueued: () => void
  onTelegramReset: () => void
}) {
  const [text, setText] = useState("")
  const [submitting, setSubmitting] = useState(false)
  const [feedback, setFeedback] = useState<EnqueueResult | null>(null)

  const links = useMemo(() => extractLinks(text), [text])

  function removeLink(target: string) {
    const remaining = links.filter((link) => link !== target)
    setText(remaining.join("\n"))
  }

  async function submitLinks() {
    if (links.length === 0 || submitting) return
    setSubmitting(true)
    setFeedback(null)
    try {
      const result = await enqueueAll([], links)
      setFeedback(result)
      if (result.added > 0) {
        toast.success(`已加入 ${result.added} 个下载任务`)
        onEnqueued()
      } else if (result.duplicates > 0 && result.errors.length === 0) {
        toast.info(`跳过 ${result.duplicates} 个已存在的视频`)
      } else if (result.errors.length > 0) {
        toast.error("部分或全部链接未能加入队列")
      }
      if (result.errors.length === 0) {
        setText("")
      } else {
        const failed = result.errors
          .map((item) => item.entry)
          .filter((entry): entry is string => Boolean(entry))
        if (failed.length > 0) {
          setText(failed.join("\n"))
        }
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

  function handleSubmit(event: FormEvent) {
    event.preventDefault()
    void submitLinks()
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
      event.preventDefault()
      void submitLinks()
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <div className="flex shrink-0 items-center justify-between gap-4 border-b px-6 py-5">
        <div className="flex flex-col gap-0.5">
          <h2 className="text-lg font-semibold tracking-tight text-foreground">链接解析</h2>
          <p className="text-sm text-muted-foreground">
            粘贴一条或多条 Telegram 消息链接，或直接粘贴整段转发文本。
          </p>
        </div>
      </div>

      <ScrollArea className="min-h-0 flex-1">
        <form
          onSubmit={handleSubmit}
          className="mx-auto flex w-full max-w-2xl flex-col gap-5 px-6 py-6 pr-7"
        >
          {feedback && <EnqueueFeedback result={feedback} onDismiss={() => setFeedback(null)} />}

          <div className="flex flex-col overflow-hidden rounded-2xl bg-card ring-1 ring-border/80 focus-within:ring-2 focus-within:ring-primary/40">
            <Textarea
              id="links-input"
              aria-label="Telegram 消息链接"
              value={text}
              onChange={(event) => setText(event.target.value)}
              onKeyDown={handleKeyDown}
              rows={7}
              placeholder={"https://t.me/channel/1234\nhttps://t.me/c/1234567890/56?single\n可直接粘贴包含多条链接的整段消息文本"}
              className="min-h-40 resize-y rounded-none border-0 bg-transparent px-4 pt-4 pb-3 font-mono text-xs leading-relaxed shadow-none focus-visible:ring-0"
            />
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 bg-muted/25 px-4 py-2.5">
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                <span className="tabular-nums">
                  {links.length > 0 ? `已识别 ${links.length} 条去重链接` : "等待粘贴链接"}
                </span>
                {links.length > 20 && <span>· 自动分批提交</span>}
              </div>

              <div className="flex items-center gap-2">
                {text.length > 0 && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={submitting}
                    onClick={() => setText("")}
                  >
                    <IconTrash data-icon="inline-start" />
                    清空
                  </Button>
                )}
                <Button type="submit" size="sm" disabled={links.length === 0 || submitting}>
                  {submitting ? (
                    <Spinner data-icon="inline-start" />
                  ) : (
                    <IconDownload data-icon="inline-start" />
                  )}
                  {submitting
                    ? "正在解析"
                    : `加入队列${links.length > 0 ? `（${links.length}）` : ""}`}
                </Button>
              </div>
            </div>
          </div>

          {links.length > 0 && (
            <div className="flex flex-col gap-2">
              <span className="text-xs font-medium tracking-wide text-muted-foreground">
                待解析清单
              </span>
              <div className="flex flex-col overflow-hidden rounded-2xl bg-card ring-1 ring-border/75">
                {links.map((url, idx) => {
                  const isSingle = /[?&]single(?:&|$)/i.test(url)
                  return (
                    <div
                      key={url}
                      className={cn(
                        "flex items-center justify-between gap-3 px-4 py-2.5 text-xs",
                        idx > 0 && "border-t border-border/60"
                      )}
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        <span className="w-5 shrink-0 font-mono text-[11px] text-muted-foreground tabular-nums">
                          {String(idx + 1).padStart(2, "0")}
                        </span>
                        <IconLink className="size-3.5 shrink-0 text-primary" />
                        <span className="truncate font-mono text-foreground">
                          {shortLink(url)}
                        </span>
                        {isSingle && (
                          <Badge variant="secondary" className="h-4 px-1.5 text-[10px] font-normal">
                            单条
                          </Badge>
                        )}
                      </div>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-xs"
                        aria-label={`移除 ${url}`}
                        onClick={() => removeLink(url)}
                        className="shrink-0 text-muted-foreground hover:text-foreground"
                      >
                        <IconX />
                      </Button>
                    </div>
                  )
                })}
              </div>
            </div>
          )}

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5 rounded-2xl bg-muted/35 p-4 ring-1 ring-border/60">
              <div className="flex items-center gap-1.5 text-xs font-medium text-foreground">
                <IconCheck className="size-4 text-success" />
                <span>支持解析</span>
              </div>
              <p className="text-xs leading-relaxed text-muted-foreground">
                公开频道、账号已加入的私有频道或超级群、论坛话题以及含视频的媒体相册；带{" "}
                <span className="font-mono text-foreground">?single</span> 仅下载指定消息。
              </p>
            </div>
            <div className="flex flex-col gap-1.5 rounded-2xl bg-muted/35 p-4 ring-1 ring-border/60">
              <div className="flex items-center gap-1.5 text-xs font-medium text-foreground">
                <IconBan className="size-4 text-muted-foreground" />
                <span>不支持范围</span>
              </div>
              <p className="text-xs leading-relaxed text-muted-foreground">
                外部网站链接、评论链接、故事、未加入私有频道、付费媒体或阅后即焚媒体。开启内容保护的频道默认不支持，可在设置中允许下载。
              </p>
            </div>
          </div>
        </form>
      </ScrollArea>
    </div>
  )
}
