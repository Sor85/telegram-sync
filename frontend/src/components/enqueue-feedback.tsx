import { IconAlertCircle, IconCircleCheck, IconX } from "@tabler/icons-react"

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import type { EnqueueResult } from "@/lib/api"

export function EnqueueFeedback({
  result,
  onDismiss,
}: {
  result: EnqueueResult
  onDismiss: () => void
}) {
  const hasErrors = result.errors.length > 0
  const parts: string[] = []
  if (result.added > 0) parts.push(`已加入 ${result.added} 个下载任务`)
  if (result.duplicates > 0) parts.push(`跳过 ${result.duplicates} 个重复文件`)
  if (hasErrors) parts.push(`${result.errors.length} 项未能加入`)

  return (
    <Alert
      variant={hasErrors && result.added === 0 ? "destructive" : "default"}
      className="relative rounded-xl border-border/80 bg-card pr-10 shadow-xs"
    >
      {hasErrors && result.added === 0 ? (
        <IconAlertCircle className="text-destructive" />
      ) : (
        <IconCircleCheck className="text-success" />
      )}
      <AlertTitle className="text-sm font-medium">
        {parts.join("，") || "没有可添加的任务"}
      </AlertTitle>
      {hasErrors && (
        <AlertDescription className="mt-1.5 flex flex-col gap-1.5">
          {result.errors.map((item, idx) => (
            <div
              key={`${item.entry ?? "notice"}-${idx}`}
              className="flex flex-wrap items-baseline gap-1.5 text-xs"
            >
              {item.entry && (
                <span className="max-w-full truncate rounded-md bg-muted px-1.5 py-0.5 font-mono text-[11px] text-foreground">
                  {item.entry}
                </span>
              )}
              <span>{item.error}</span>
            </div>
          ))}
        </AlertDescription>
      )}
      <Button
        type="button"
        variant="ghost"
        size="icon-xs"
        aria-label="关闭提示"
        onClick={onDismiss}
        className="absolute top-2.5 right-2.5 text-muted-foreground hover:text-foreground"
      >
        <IconX />
      </Button>
    </Alert>
  )
}
