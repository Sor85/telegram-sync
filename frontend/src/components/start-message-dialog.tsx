import { useCallback, useEffect, useRef, useState } from "react"
import { IconFile, IconLink, IconMovie, IconPhoto } from "@tabler/icons-react"

import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { api, type SavedItem, type SavedKind } from "@/lib/api"
import { formatBytes, formatDate } from "@/lib/format"
import { cn } from "@/lib/utils"

const KIND_TILE: Record<
  SavedKind,
  { icon: typeof IconMovie; tileClass: string }
> = {
  video: { icon: IconMovie, tileClass: "bg-kind-video/12 text-kind-video" },
  photo: { icon: IconPhoto, tileClass: "bg-kind-photo/12 text-kind-photo" },
  file: { icon: IconFile, tileClass: "bg-kind-file/12 text-kind-file" },
  link: { icon: IconLink, tileClass: "bg-kind-link/12 text-kind-link" },
}

function itemTitle(item: SavedItem) {
  return item.filename ?? `包含 ${item.links.length} 条消息链接`
}

// Stored with the setting so the chosen message stays recognizable without refetching it.
export function startNote(item: SavedItem) {
  return `${itemTitle(item)} · ${formatDate(new Date(item.date))}`.slice(0, 200)
}

export function StartMessageDialog({
  open,
  kinds,
  selected,
  onOpenChange,
  onSelect,
  onTelegramReset,
}: {
  open: boolean
  kinds: SavedKind[]
  selected: number
  onOpenChange: (open: boolean) => void
  onSelect: (item: SavedItem) => void
  onTelegramReset: () => void
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="gap-3 rounded-2xl p-5 text-sm leading-normal sm:max-w-lg">
        <DialogHeader className="gap-1.5 pr-6">
          <DialogTitle className="text-sm font-semibold">
            选择起始消息
          </DialogTitle>
          <DialogDescription className="text-xs leading-relaxed">
            同步从所选消息开始（包含该消息），更早的收藏不再扫描。列表按当前同步类型筛选，从新到旧排列。
          </DialogDescription>
        </DialogHeader>

        {/* Content unmounts on close, so each opening starts from the newest page. */}
        <StartMessageList
          kindsKey={kinds.join(",")}
          selected={selected}
          onSelect={onSelect}
          onTelegramReset={onTelegramReset}
        />

        <DialogFooter className="-mx-5 -mb-5 rounded-b-2xl px-5 py-3.5">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => onOpenChange(false)}
          >
            取消
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function StartMessageList({
  kindsKey,
  selected,
  onSelect,
  onTelegramReset,
}: {
  // Polling hands over a fresh kinds array every few seconds; keying on its contents avoids reloading.
  kindsKey: string
  selected: number
  onSelect: (item: SavedItem) => void
  onTelegramReset: () => void
}) {
  const [items, setItems] = useState<SavedItem[]>([])
  const [nextBefore, setNextBefore] = useState<number | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const requestId = useRef(0)

  const fetchPage = useCallback(
    (before: number) => {
      const id = ++requestId.current
      return api
        .saved(before, kindsKey.split(",") as SavedKind[])
        .then((page) => {
          if (id !== requestId.current) return
          setError(null)
          setItems((previous) => {
            const seen = new Set(previous.map((item) => item.id))
            return [
              ...previous,
              ...page.items.filter((item) => !seen.has(item.id)),
            ]
          })
          setNextBefore(page.next_before)
        })
        .catch((err) => {
          if (id !== requestId.current) return
          const apiErr = err as { status?: number; message: string }
          if (apiErr.status === 409) {
            onTelegramReset()
            return
          }
          setError(apiErr.message)
        })
        .finally(() => {
          if (id === requestId.current) setLoading(false)
        })
    },
    [kindsKey, onTelegramReset]
  )

  useEffect(() => {
    const requests = requestId
    void fetchPage(0)
    // Responses that arrive after the dialog closes are dropped.
    return () => {
      requests.current++
    }
  }, [fetchPage])

  function loadMore(before: number) {
    setLoading(true)
    void fetchPage(before)
  }

  return (
    <>
      {error && (
        <Alert variant="destructive" className="rounded-xl">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      <ScrollArea className="-mx-5" viewportClassName="max-h-[min(60vh,480px)]">
        <div className="flex flex-col gap-1 px-5 pr-6">
          {loading && items.length === 0
            ? Array.from({ length: 5 }).map((_, index) => (
                <div
                  key={index}
                  className="flex items-center gap-3 rounded-xl p-2.5"
                >
                  <Skeleton className="size-9 rounded-xl" />
                  <div className="flex flex-1 flex-col gap-2">
                    <Skeleton className="h-3.5 w-2/5" />
                    <Skeleton className="h-3 w-3/5" />
                  </div>
                </div>
              ))
            : items.map((item) => {
                const { icon: KindIcon, tileClass } =
                  KIND_TILE[item.kind ?? "link"]
                const active = item.id === selected
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => onSelect(item)}
                    aria-pressed={active}
                    className={cn(
                      "flex w-full items-start gap-3 rounded-xl p-2.5 text-left transition-colors",
                      active
                        ? "bg-primary/10 ring-1 ring-primary/30"
                        : "hover:bg-muted/50"
                    )}
                  >
                    <div
                      className={cn(
                        "flex size-9 shrink-0 items-center justify-center rounded-xl",
                        tileClass
                      )}
                    >
                      <KindIcon className="size-4.5" stroke={1.8} />
                    </div>
                    <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <span className="truncate text-sm font-medium text-foreground">
                        {itemTitle(item)}
                      </span>
                      <div className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
                        {item.size !== null && (
                          <span className="tabular-nums">
                            {formatBytes(item.size)}
                          </span>
                        )}
                        <span className="tabular-nums">
                          {formatDate(new Date(item.date))}
                        </span>
                        <span className="font-mono text-[11px] tabular-nums">
                          #{item.id}
                        </span>
                      </div>
                      {item.caption && (
                        <p className="line-clamp-1 text-xs text-muted-foreground">
                          {item.caption}
                        </p>
                      )}
                    </div>
                  </button>
                )
              })}

          {!loading && !error && items.length === 0 && (
            <p className="py-10 text-center text-xs text-muted-foreground">
              收藏夹中没有符合当前同步类型的消息。
            </p>
          )}

          {nextBefore !== null && items.length > 0 && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={loading}
              onClick={() => loadMore(nextBefore)}
              className="mt-1 self-center"
            >
              {loading && <Spinner data-icon="inline-start" />}
              加载更早的消息
            </Button>
          )}
        </div>
      </ScrollArea>
    </>
  )
}
