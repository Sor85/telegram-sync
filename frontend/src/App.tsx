import { useCallback, useEffect, useState } from "react"
import { IconAlertTriangle, IconRefresh } from "@tabler/icons-react"
import { MotionConfig } from "motion/react"
import { toast } from "sonner"

import { CenteredScreen } from "@/components/centered-screen"
import { TelegramAuthScreen } from "@/components/telegram-auth-screen"
import { UnlockScreen } from "@/components/unlock-screen"
import { Workspace } from "@/components/workspace"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Toaster } from "@/components/ui/sonner"
import { Spinner } from "@/components/ui/spinner"
import { TooltipProvider } from "@/components/ui/tooltip"
import { api, UNAUTHORIZED_EVENT, type TelegramStatus } from "@/lib/api"

type AppPhase =
  | { kind: "loading" }
  | { kind: "error"; message: string }
  | { kind: "locked" }
  | { kind: "setup" }
  | { kind: "telegram"; status: TelegramStatus }
  | { kind: "ready"; account: TelegramStatus }

export function App() {
  const [phase, setPhase] = useState<AppPhase>({ kind: "loading" })

  const fetchState = useCallback(async (): Promise<AppPhase> => {
    try {
      const session = await api.session()
      if (session.setup_required) {
        return { kind: "setup" }
      }
      if (!session.authorized) {
        return { kind: "locked" }
      }
      const tg = await api.telegram()
      if (tg.step === "ready") {
        return { kind: "ready", account: tg }
      }
      return { kind: "telegram", status: tg }
    } catch (err) {
      return { kind: "error", message: (err as Error).message }
    }
  }, [])

  const bootstrap = useCallback(async () => {
    setPhase({ kind: "loading" })
    const next = await fetchState()
    setPhase(next)
  }, [fetchState])

  useEffect(() => {
    let active = true
    void fetchState().then((next) => {
      if (active) setPhase(next)
    })
    return () => {
      active = false
    }
  }, [fetchState])

  useEffect(() => {
    const onUnauthorized = () => {
      setPhase({ kind: "locked" })
    }
    window.addEventListener(UNAUTHORIZED_EVENT, onUnauthorized)
    return () => window.removeEventListener(UNAUTHORIZED_EVENT, onUnauthorized)
  }, [])

  const handleLock = useCallback(async () => {
    try {
      await api.lock()
    } catch (err) {
      toast.error((err as Error).message)
    }
    setPhase({ kind: "locked" })
  }, [])

  const handleTelegramChange = useCallback((next: TelegramStatus) => {
    if (next.step === "ready") {
      setPhase({ kind: "ready", account: next })
    } else {
      setPhase({ kind: "telegram", status: next })
    }
  }, [])

  return (
    <MotionConfig reducedMotion="user">
      <TooltipProvider delayDuration={250}>
        {phase.kind === "loading" && (
          <CenteredScreen>
            <Card className="rounded-2xl border-0 shadow-lg ring-1 ring-border/75">
              <CardContent className="flex flex-col items-center gap-3 py-12">
                <Spinner className="size-6 text-primary" />
                <div className="flex flex-col items-center gap-0.5 text-center">
                  <span className="text-sm font-medium">正在连接服务</span>
                  <span className="text-xs text-muted-foreground">检查会话与 Telegram 状态</span>
                </div>
              </CardContent>
            </Card>
          </CenteredScreen>
        )}

        {phase.kind === "error" && (
          <CenteredScreen>
            <Card className="rounded-2xl border-0 shadow-lg ring-1 ring-border/75">
              <CardHeader className="gap-1.5 px-6 pt-6">
                <div className="mb-1 flex size-10 items-center justify-center rounded-xl bg-destructive/10 text-destructive">
                  <IconAlertTriangle className="size-5" stroke={1.75} />
                </div>
                <CardTitle className="text-base font-semibold tracking-tight">服务暂不可用</CardTitle>
                <CardDescription>未能从后端获取当前状态，请确认服务已启动且网络可达。</CardDescription>
              </CardHeader>
              <CardContent className="px-6">
                <Alert variant="destructive">
                  <AlertDescription>{phase.message}</AlertDescription>
                </Alert>
              </CardContent>
              <CardFooter className="bg-transparent px-6 pt-2 pb-6">
                <Button onClick={() => void bootstrap()} className="h-10 w-full rounded-xl">
                  <IconRefresh data-icon="inline-start" />
                  重试连接
                </Button>
              </CardFooter>
            </Card>
          </CenteredScreen>
        )}

        {phase.kind === "setup" && (
          <UnlockScreen key="setup" setupRequired onUnlocked={() => void bootstrap()} />
        )}

        {phase.kind === "locked" && <UnlockScreen key="unlock" onUnlocked={() => void bootstrap()} />}

        {phase.kind === "telegram" && (
          <TelegramAuthScreen
            status={phase.status}
            onStatusChange={handleTelegramChange}
            onLock={() => void handleLock()}
          />
        )}

        {phase.kind === "ready" && (
          <Workspace
            accountName={phase.account.name || "Telegram"}
            accountAvatar={phase.account.avatar_version && api.telegramAvatarUrl(phase.account.avatar_version)}
            onLock={() => void handleLock()}
            onTelegramStatus={handleTelegramChange}
            onTelegramReset={() => void bootstrap()}
          />
        )}

        <Toaster position="bottom-right" richColors />
      </TooltipProvider>
    </MotionConfig>
  )
}

export default App
