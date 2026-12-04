import { useMemo, useState, type FormEvent, type KeyboardEvent } from "react"
import {
  IconBan,
  IconCheck,
  IconDownload,
  IconLink,
  IconSettings,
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
  onOpenSettings,
}: {
  onEnqueued: () => void
  onTelegramReset: () => void
  onOpenSettings?: () => void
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
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-border/75 bg-card/65 px-6 py-4 backdrop-blur-sm">
        <div className="flex flex-col gap-0.5">
          <div className="flex items-center gap-2.5">
            <h1 className="text-lg font-semibold tracking-tight text-foreground">链接解析</h1>
            {links.length > 0 && (
              <span className="rounded-full bg-kind-link/12 px-2.5 py-0.5 font-mono text-[11px] font-medium text-kind-link tabular-nums">
                已识别 {links.length} 条
              </span>
            )}
          </div>
          <p className="text-xs text-muted-foreground">
            粘贴一条或多条 Telegram 消息链接，或直接粘贴整段包含链接的转发文本。
          </p>
        </div>

        <span className="hidden items-center gap-1.5 rounded-lg bg-muted/70 px-2.5 py-1 font-mono text-[11px] text-muted-foreground sm:inline-flex">
          Ctrl / ⌘ + Enter 快速提交
        </span>
      </header>

      <ScrollArea className="min-h-0 flex-1">
        <form
          onSubmit={handleSubmit}
          className="mx-auto flex w-full max-w-6xl flex-col gap-5 px-6 py-5 pr-7"
        >
          {feedback && <EnqueueFeedback result={feedback} onDismiss={() => setFeedback(null)} />}

          <div className="grid items-start gap-5 lg:grid-cols-[1.15fr_0.85fr]">
            <div className="flex flex-col overflow-hidden rounded-2xl bg-card shadow-[0_1px_2px_rgba(0,0,0,0.03)] ring-1 ring-border/80 focus-within:ring-2 focus-within:ring-primary/45">
              <div className="flex items-center justify-between border-b border-border/60 bg-muted/25 px-4 py-2.5">
                <span className="text-xs font-medium text-foreground">消息链接或转发文本</span>
                <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                  {links.length > 0 ? `${links.length} 条去重链接` : "自动识别 t.me / telegram.me"}
                </span>
              </div>

              <Textarea
                id="links-input"
                aria-label="Telegram 消息链接"
                value={text}
                onChange={(event) => setText(event.target.value)}
                onKeyDown={handleKeyDown}
                rows={11}
                placeholder={
                  "https://t.me/channel/1234\nhttps://t.me/c/1234567890/56?single\n\n支持直接粘贴包含多条链接的整段消息文本，系统会自动提取并去重。"
                }
                className="min-h-60 resize-y rounded-none border-0 bg-transparent px-4 py-4 font-mono text-xs leading-relaxed shadow-none focus-visible:ring-0"
              />

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 bg-muted/25 px-4 py-3">
                <div className="flex items-center gap-2 text-xs text-muted-foreground">
                  <span className="tabular-nums">
                    {links.length > 0 ? `已识别 ${links.length} 条去重链接` : "等待粘贴链接"}
                  </span>
                  {links.length > 20 && (
                    <Badge variant="secondary" className="rounded-full text-[10.5px] font-normal">
                      超过 20 条自动分批提交
                    </Badge>
                  )}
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
                  <Button
                    type="submit"
                    size="sm"
                    disabled={links.length === 0 || submitting}
                    className="rounded-xl px-4"
                  >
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

            <div className="flex flex-col gap-4">
              <div className="flex flex-col overflow-hidden rounded-2xl bg-card shadow-[0_1px_2px_rgba(0,0,0,0.03)] ring-1 ring-border/80">
                <div className="flex items-center justify-between border-b border-border/60 px-4 py-3">
                  <span className="text-xs font-semibold text-foreground">待解析清单</span>
                  <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                    {links.length} 条
                  </span>
                </div>

                {links.length === 0 ? (
                  <div className="flex flex-col items-center justify-center gap-2 px-5 py-10 text-center">
                    <span className="flex size-9 items-center justify-center rounded-xl bg-muted text-muted-foreground">
                      <IconLink className="size-4.5" />
                    </span>
                    <p className="text-xs text-muted-foreground">
                      在左侧粘贴链接后，这里会实时列出提取结果，可逐条移除或核对单条标记。
                    </p>
                  </div>
                ) : (
                  <div className="flex flex-col">
                    {links.map((url, idx) => {
                      const isSingle = /[?&]single(?:&|$)/i.test(url)
                      return (
                        <div
                          key={url}
                          className={cn(
                            "flex items-center justify-between gap-2.5 px-4 py-2.5 text-xs transition-colors hover:bg-muted/30",
                            idx > 0 && "border-t border-border/60"
                          )}
                        >
                          <div className="flex min-w-0 items-center gap-2.5">
                            <span className="w-5 shrink-0 font-mono text-[11px] text-muted-foreground tabular-nums">
                              {String(idx + 1).padStart(2, "0")}
                            </span>
                            <IconLink className="size-3.5 shrink-0 text-kind-link" />
                            <span className="truncate font-mono text-foreground">
                              {shortLink(url)}
                            </span>
                            {isSingle && (
                              <Badge
                                variant="secondary"
                                className="h-4.5 shrink-0 rounded-md px-1.5 text-[10px] font-normal"
                              >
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
                )}
              </div>

              <div className="flex flex-col gap-3 rounded-2xl bg-card p-4 shadow-[0_1px_2px_rgba(0,0,0,0.03)] ring-1 ring-border/80">
                <div className="flex flex-col gap-1.5">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                    <span className="flex size-5 items-center justify-center rounded-md bg-success/12 text-success">
                      <IconCheck className="size-3.5" />
                    </span>
                    <span>支持解析</span>
                  </div>
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    公开频道、账号已加入的私有频道或超级群、论坛话题以及含视频的媒体相册；带{" "}
                    <span className="rounded bg-muted px-1 py-0.5 font-mono text-[11px] text-foreground">
                      ?single
                    </span>{" "}
                    仅下载指定消息。
                  </p>
                </div>

                <div className="h-px bg-border/60" />

                <div className="flex flex-col gap-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                      <span className="flex size-5 items-center justify-center rounded-md bg-muted text-muted-foreground">
                        <IconBan className="size-3.5" />
                      </span>
                      <span>不支持范围</span>
                    </div>
                    {onOpenSettings && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="xs"
                        onClick={onOpenSettings}
                        className="text-xs text-muted-foreground hover:text-foreground"
                      >
                        <IconSettings data-icon="inline-start" />
                        受保护内容设置
                      </Button>
                    )}
                  </div>
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    外部网站链接、评论链接、故事、未加入私有频道、付费媒体或阅后即焚媒体。开启内容保护的频道默认不支持，可在设置中允许下载。
                  </p>
                </div>
              </div>
            </div>
          </div>
        </form>
      </ScrollArea>
    </div>
  )
}
