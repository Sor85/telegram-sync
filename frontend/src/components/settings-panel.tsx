import { useEffect, useState, type FormEvent } from "react"
import {
  IconCheck,
  IconCpu,
  IconDeviceDesktop,
  IconExternalLink,
  IconEye,
  IconEyeOff,
  IconKey,
  IconLock,
  IconLogout,
  IconMoon,
  IconShieldCheck,
  IconShieldLock,
  IconSun,
} from "@tabler/icons-react"
import { toast } from "sonner"

import { SyncCard } from "@/components/sync-card"
import { useTheme } from "@/components/theme-provider"
import { Alert, AlertDescription } from "@/components/ui/alert"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog"
import { Avatar, AvatarBadge, AvatarFallback } from "@/components/ui/avatar"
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
import { Separator } from "@/components/ui/separator"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { api, type RuntimeSettings, type TelegramStatus } from "@/lib/api"

const WORKER_OPTIONS = [
  { value: "1", label: "1 路", hint: "单任务顺序下载，最省带宽" },
  { value: "2", label: "2 路", hint: "默认均衡档位，兼顾速度与限流" },
  { value: "3", label: "3 路", hint: "较高吞吐，适合稳定网络" },
  { value: "4", label: "4 路", hint: "最高并发，密集下载可能触发限流" },
]

function initials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return "TG"
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase()
  return (parts[0][0] + parts[1][0]).toUpperCase()
}

export function SettingsPanel({
  accountName,
  onLock,
  onTelegramStatus,
  onViewQueue,
}: {
  accountName: string
  onLock: () => void
  onTelegramStatus: (next: TelegramStatus) => void
  onViewQueue: () => void
}) {
  const { theme, setTheme } = useTheme()
  const [settings, setSettings] = useState<RuntimeSettings | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)

  const [apiId, setApiId] = useState("")
  const [apiHash, setApiHash] = useState("")
  const [hashVisible, setHashVisible] = useState(false)
  const [savingApi, setSavingApi] = useState(false)
  const [apiError, setApiError] = useState<string | null>(null)

  const [savingWorkers, setSavingWorkers] = useState(false)
  const [savingProtected, setSavingProtected] = useState(false)
  const [loggingOut, setLoggingOut] = useState(false)

  useEffect(() => {
    let active = true
    api
      .settings()
      .then((data) => {
        if (!active) return
        setSettings(data)
        setApiId(data.api_id ? String(data.api_id) : "")
        setLoadError(null)
      })
      .catch((err) => {
        if (!active) return
        setLoadError((err as Error).message)
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [])

  async function handleSaveApi(event: FormEvent) {
    event.preventDefault()
    const trimmedId = apiId.trim()
    const trimmedHash = apiHash.trim()
    if (!trimmedId) {
      setApiError("需要填写 API ID。")
      return
    }
    if (!trimmedHash && !settings?.api_hash_configured) {
      setApiError("首次配置需要同时填写 API Hash。")
      return
    }
    setSavingApi(true)
    setApiError(null)
    try {
      const saved = await api.saveSettings({
        api_id: trimmedId,
        ...(trimmedHash ? { api_hash: trimmedHash } : {}),
      })
      setSettings(saved)
      setApiId(saved.api_id ? String(saved.api_id) : "")
      setApiHash("")
      toast.success("Telegram API 凭据已更新并立即生效")
      if (saved.telegram.step !== "ready") {
        onTelegramStatus(saved.telegram)
      }
    } catch (err) {
      setApiError((err as Error).message)
    } finally {
      setSavingApi(false)
    }
  }

  async function handleWorkersChange(value: string) {
    if (!value || !settings) return
    const nextWorkers = Number(value)
    if (nextWorkers === settings.workers) return
    setSavingWorkers(true)
    try {
      const saved = await api.saveSettings({ workers: nextWorkers })
      setSettings(saved)
      toast.success(`下载并发数已调整为 ${nextWorkers} 路`)
    } catch (err) {
      toast.error((err as Error).message)
    } finally {
      setSavingWorkers(false)
    }
  }

  async function handleProtectedChange(value: string) {
    if (!value || !settings) return
    const nextProtected = value === "allow"
    if (nextProtected === settings.allow_protected) return
    setSavingProtected(true)
    try {
      const saved = await api.saveSettings({ allow_protected: nextProtected })
      setSettings(saved)
      toast.success(nextProtected ? "已允许下载受保护内容" : "已禁止下载受保护内容")
    } catch (err) {
      toast.error((err as Error).message)
    } finally {
      setSavingProtected(false)
    }
  }

  async function handleLogoutTelegram() {
    setLoggingOut(true)
    try {
      const next = await api.logoutTelegram()
      toast.success("已退出当前 Telegram 会话")
      onTelegramStatus(next)
    } catch (err) {
      toast.error((err as Error).message)
    } finally {
      setLoggingOut(false)
    }
  }

  const activeWorkerInfo = WORKER_OPTIONS.find(
    (item) => Number(item.value) === (settings?.workers ?? 2)
  )

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <div className="flex shrink-0 items-center justify-between gap-4 border-b px-6 py-5">
        <div className="flex flex-col gap-0.5">
          <h2 className="text-lg font-semibold tracking-tight text-foreground">设置</h2>
          <p className="text-sm text-muted-foreground">
            管理收藏夹同步、Telegram API 凭据、下载并发、受保护内容与会话安全，修改后实时生效。
          </p>
        </div>
      </div>

      <ScrollArea className="min-h-0 flex-1">
        <div className="mx-auto flex w-full max-w-2xl flex-col gap-5 px-6 py-6 pr-7">
          {loadError && (
            <Alert variant="destructive">
              <AlertDescription>{loadError}</AlertDescription>
            </Alert>
          )}

          {loading ? (
            <div className="flex flex-col gap-4">
              <Skeleton className="h-56 w-full rounded-2xl" />
              <Skeleton className="h-36 w-full rounded-2xl" />
              <Skeleton className="h-44 w-full rounded-2xl" />
            </div>
          ) : (
            <>
              <SyncCard onViewQueue={onViewQueue} />

              <Card className="rounded-2xl shadow-none ring-1 ring-border/75">
                <CardHeader className="px-6 pt-5 pb-1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <span className="flex size-8 items-center justify-center rounded-lg bg-primary/10 text-primary">
                        <IconKey className="size-4" />
                      </span>
                      <div>
                        <CardTitle className="text-sm font-semibold">Telegram API 凭据</CardTitle>
                        <CardDescription className="text-xs">
                          保存在本地数据目录的 settings.json，优先于环境变量生效。
                        </CardDescription>
                      </div>
                    </div>
                    {settings && (
                      <Badge
                        variant={settings.sources.api === "none" ? "destructive" : "secondary"}
                        className="font-normal"
                      >
                        {settings.sources.api === "webui" && "WebUI 已保存"}
                        {settings.sources.api === "env" && "来自环境变量"}
                        {settings.sources.api === "none" && "未配置"}
                      </Badge>
                    )}
                  </div>
                </CardHeader>

                <form onSubmit={handleSaveApi}>
                  <CardContent className="flex flex-col gap-4 px-6 py-4">
                    {apiError && (
                      <Alert variant="destructive">
                        <AlertDescription>{apiError}</AlertDescription>
                      </Alert>
                    )}

                    <FieldGroup className="gap-4">
                      <Field>
                        <FieldLabel htmlFor="settings-api-id">API ID</FieldLabel>
                        <Input
                          id="settings-api-id"
                          type="text"
                          inputMode="numeric"
                          value={apiId}
                          onChange={(event) => {
                            setApiId(event.target.value.replace(/\D/g, ""))
                            if (apiError) setApiError(null)
                          }}
                          placeholder="例如 12345678"
                          className="h-9 rounded-xl font-mono text-sm"
                        />
                      </Field>

                      <Field>
                        <FieldLabel htmlFor="settings-api-hash">API Hash</FieldLabel>
                        <div className="relative flex items-center">
                          <Input
                            id="settings-api-hash"
                            type={hashVisible ? "text" : "password"}
                            value={apiHash}
                            onChange={(event) => {
                              setApiHash(event.target.value)
                              if (apiError) setApiError(null)
                            }}
                            placeholder={
                              settings?.api_hash_configured
                                ? `已配置（${settings.api_hash_preview}），留空保留当前值`
                                : "输入 32 位十六进制字符串"
                            }
                            className="h-9 rounded-xl pr-10 font-mono text-sm"
                          />
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-sm"
                            aria-label={hashVisible ? "隐藏 API Hash" : "显示 API Hash"}
                            onClick={() => setHashVisible((prev) => !prev)}
                            className="absolute right-1 text-muted-foreground"
                          >
                            {hashVisible ? <IconEyeOff /> : <IconEye />}
                          </Button>
                        </div>
                        <FieldDescription>
                          在{" "}
                          <a
                            href="https://my.telegram.org"
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-0.5 text-primary underline-offset-4 hover:underline"
                          >
                            my.telegram.org
                            <IconExternalLink className="size-3" />
                          </a>{" "}
                          的 API development tools 获取。更换凭据后将重新建立 MTProto 连接。
                        </FieldDescription>
                      </Field>
                    </FieldGroup>
                  </CardContent>

                  <CardFooter className="justify-end rounded-b-2xl bg-muted/30 px-6 py-3">
                    <Button
                      type="submit"
                      size="sm"
                      disabled={
                        savingApi ||
                        !apiId.trim() ||
                        (!apiHash.trim() && !settings?.api_hash_configured)
                      }
                    >
                      {savingApi ? (
                        <Spinner data-icon="inline-start" />
                      ) : (
                        <IconCheck data-icon="inline-start" />
                      )}
                      {savingApi ? "正在保存" : "保存凭据"}
                    </Button>
                  </CardFooter>
                </form>
              </Card>

              <Card className="rounded-2xl shadow-none ring-1 ring-border/75">
                <CardHeader className="px-6 pt-5 pb-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <span className="flex size-8 items-center justify-center rounded-lg bg-primary/10 text-primary">
                        <IconCpu className="size-4" />
                      </span>
                      <div>
                        <CardTitle className="text-sm font-semibold">下载引擎并发</CardTitle>
                        <CardDescription className="text-xs">
                          同时运行的 MTProto 下载任务数，调整后动态生效，不中断正在下载的文件。
                        </CardDescription>
                      </div>
                    </div>
                    {savingWorkers && <Spinner className="text-muted-foreground" />}
                  </div>
                </CardHeader>
                <CardContent className="flex flex-col gap-3 px-6 pb-5">
                  <ToggleGroup
                    type="single"
                    variant="outline"
                    spacing={0}
                    value={String(settings?.workers ?? 2)}
                    onValueChange={(value) => void handleWorkersChange(value)}
                    disabled={savingWorkers}
                    className="w-full"
                  >
                    {WORKER_OPTIONS.map((item) => (
                      <ToggleGroupItem
                        key={item.value}
                        value={item.value}
                        className="h-9 flex-1 text-sm tabular-nums"
                      >
                        {item.label}
                      </ToggleGroupItem>
                    ))}
                  </ToggleGroup>
                  {activeWorkerInfo && (
                    <p className="text-xs text-muted-foreground">{activeWorkerInfo.hint}。</p>
                  )}
                </CardContent>
              </Card>

              <Card className="rounded-2xl shadow-none ring-1 ring-border/75">
                <CardHeader className="px-6 pt-5 pb-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <span className="flex size-8 items-center justify-center rounded-lg bg-primary/10 text-primary">
                        {settings?.allow_protected ? (
                          <IconShieldCheck className="size-4" />
                        ) : (
                          <IconShieldLock className="size-4" />
                        )}
                      </span>
                      <div>
                        <CardTitle className="text-sm font-semibold">受保护内容</CardTitle>
                        <CardDescription className="text-xs">
                          针对开启内容保护（禁止转发与保存）的频道或群组中的视频。
                        </CardDescription>
                      </div>
                    </div>
                    {savingProtected && <Spinner className="text-muted-foreground" />}
                  </div>
                </CardHeader>
                <CardContent className="flex flex-col gap-3 px-6 pb-5">
                  <ToggleGroup
                    type="single"
                    variant="outline"
                    spacing={0}
                    value={settings?.allow_protected ? "allow" : "block"}
                    onValueChange={(value) => void handleProtectedChange(value)}
                    disabled={savingProtected}
                    className="w-full"
                  >
                    <ToggleGroupItem value="block" className="h-9 flex-1 gap-1.5 text-sm">
                      <IconLock data-icon="inline-start" />
                      禁止下载
                    </ToggleGroupItem>
                    <ToggleGroupItem value="allow" className="h-9 flex-1 gap-1.5 text-sm">
                      <IconShieldCheck data-icon="inline-start" />
                      允许下载
                    </ToggleGroupItem>
                  </ToggleGroup>
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    {settings?.allow_protected
                      ? "允许下载受保护内容时，使用当前账号可读取的受保护视频均可加入队列。付费媒体和阅后即焚媒体仍然不可下载。"
                      : "禁止下载受保护内容时，此类视频无法加入队列。仅下载自己有权保存的内容。"}
                  </p>
                </CardContent>
              </Card>

              <Card className="rounded-2xl shadow-none ring-1 ring-border/75">
                <CardHeader className="px-6 pt-5 pb-3">
                  <CardTitle className="text-sm font-semibold">外观主题</CardTitle>
                  <CardDescription className="text-xs">
                    选择界面配色模式，偏好仅保存在当前浏览器。
                  </CardDescription>
                </CardHeader>
                <CardContent className="px-6 pb-5">
                  <ToggleGroup
                    type="single"
                    variant="outline"
                    spacing={0}
                    value={theme}
                    onValueChange={(value) => {
                      if (value) setTheme(value as "light" | "dark" | "system")
                    }}
                    className="w-full"
                  >
                    <ToggleGroupItem value="light" className="h-9 flex-1 gap-1.5">
                      <IconSun data-icon="inline-start" />
                      浅色
                    </ToggleGroupItem>
                    <ToggleGroupItem value="dark" className="h-9 flex-1 gap-1.5">
                      <IconMoon data-icon="inline-start" />
                      深色
                    </ToggleGroupItem>
                    <ToggleGroupItem value="system" className="h-9 flex-1 gap-1.5">
                      <IconDeviceDesktop data-icon="inline-start" />
                      跟随系统
                    </ToggleGroupItem>
                  </ToggleGroup>
                </CardContent>
              </Card>

              <Card className="rounded-2xl shadow-none ring-1 ring-border/75">
                <CardHeader className="px-6 pt-5 pb-3">
                  <CardTitle className="text-sm font-semibold">账号与访问安全</CardTitle>
                  <CardDescription className="text-xs">
                    管理当前 Telegram 用户会话和浏览器访问权限。
                  </CardDescription>
                </CardHeader>
                <CardContent className="flex flex-col gap-4 px-6 pb-5">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <Avatar size="lg">
                        <AvatarFallback className="bg-primary/12 font-medium text-primary">
                          {initials(accountName)}
                        </AvatarFallback>
                        <AvatarBadge className="bg-success" />
                      </Avatar>
                      <div className="flex flex-col">
                        <span className="text-sm font-medium text-foreground">{accountName}</span>
                        <span className="text-xs text-muted-foreground">
                          Telegram 会话已连接
                        </span>
                      </div>
                    </div>

                    <AlertDialog>
                      <AlertDialogTrigger asChild>
                        <Button variant="destructive" size="sm" disabled={loggingOut}>
                          {loggingOut ? (
                            <Spinner data-icon="inline-start" />
                          ) : (
                            <IconLogout data-icon="inline-start" />
                          )}
                          退出账号
                        </Button>
                      </AlertDialogTrigger>
                      <AlertDialogContent>
                        <AlertDialogHeader>
                          <AlertDialogTitle>退出当前 Telegram 账号</AlertDialogTitle>
                          <AlertDialogDescription>
                            退出后将清除本地保存的 telegram.session 凭据，并回到登录引导页。已完成下载的文件不会被删除。
                          </AlertDialogDescription>
                        </AlertDialogHeader>
                        <AlertDialogFooter>
                          <AlertDialogCancel>取消</AlertDialogCancel>
                          <AlertDialogAction onClick={() => void handleLogoutTelegram()}>
                            确认退出
                          </AlertDialogAction>
                        </AlertDialogFooter>
                      </AlertDialogContent>
                    </AlertDialog>
                  </div>

                  <Separator />

                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex flex-col gap-0.5">
                      <span className="text-sm font-medium text-foreground">锁定浏览器访问</span>
                      <span className="text-xs text-muted-foreground">
                        清除当前浏览器的 HttpOnly Cookie，不影响后台队列运行。
                      </span>
                    </div>
                    <Button variant="outline" size="sm" onClick={onLock}>
                      <IconLock data-icon="inline-start" />
                      立即锁定
                    </Button>
                  </div>
                </CardContent>
              </Card>
            </>
          )}
        </div>
      </ScrollArea>
    </div>
  )
}
