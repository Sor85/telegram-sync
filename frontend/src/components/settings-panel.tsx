import { useEffect, useState, type FormEvent } from "react"
import {
  IconArrowRight,
  IconCheck,
  IconClockPlay,
  IconCpu,
  IconDeviceDesktop,
  IconExternalLink,
  IconEye,
  IconEyeOff,
  IconKey,
  IconLogout,
  IconMoon,
  IconPalette,
  IconShieldCheck,
  IconShieldLock,
  IconSun,
} from "@tabler/icons-react"
import { toast } from "sonner"

import { AccountAvatar } from "@/components/account-avatar"
import { PanelHeader } from "@/components/panel-header"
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
import { Switch } from "@/components/ui/switch"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { api, type RuntimeSettings, type TelegramStatus, type VideoQuality } from "@/lib/api"
import { cn } from "@/lib/utils"

const WORKER_OPTIONS = [
  { value: 1, label: "1 路", tag: "低占用", hint: "单任务顺序下载，最省带宽" },
  { value: 2, label: "2 路", tag: "推荐", hint: "默认均衡档位，兼顾速度与限流" },
  { value: 3, label: "3 路", tag: "高速", hint: "较高吞吐，适合稳定网络" },
  { value: 4, label: "4 路", tag: "极限", hint: "最高并发，密集下载可能触发限流" },
]

const VIDEO_QUALITY_OPTIONS: { value: VideoQuality; label: string }[] = [
  { value: "original", label: "原始文件" },
  { value: "highest", label: "最高可用" },
  { value: "1080p", label: "1080p" },
  { value: "720p", label: "720p" },
  { value: "480p", label: "480p" },
]

const THEME_OPTIONS = [
  {
    value: "light" as const,
    label: "浅色",
    icon: IconSun,
    surface: "bg-[#f8f9fb] border-[#e5e7eb]",
    bar: "bg-white border-[#e5e7eb]",
    accent: "bg-[#2481cc]",
    line: "bg-[#d1d5db]",
  },
  {
    value: "dark" as const,
    label: "深色",
    icon: IconMoon,
    surface: "bg-[#151821] border-[#2a2f3d]",
    bar: "bg-[#1d2230] border-[#2a2f3d]",
    accent: "bg-[#4aa8ff]",
    line: "bg-[#3b4254]",
  },
  {
    value: "system" as const,
    label: "跟随系统",
    icon: IconDeviceDesktop,
    surface: "bg-gradient-to-r from-[#f8f9fb] from-50% to-[#151821] to-50% border-border",
    bar: "bg-gradient-to-r from-white from-50% to-[#1d2230] to-50% border-border",
    accent: "bg-[#2481cc]",
    line: "bg-[#94a3b8]",
  },
]

export function SettingsPanel({
  accountName,
  accountAvatar,
  onTelegramStatus,
  onOpenSync,
}: {
  accountName: string
  accountAvatar?: string
  onTelegramStatus: (next: TelegramStatus) => void
  onOpenSync?: () => void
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
  const [savingQuality, setSavingQuality] = useState(false)
  const [loggingOut, setLoggingOut] = useState(false)
  const savingSettings = savingApi || savingWorkers || savingProtected || savingQuality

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
    if (savingSettings) return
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

  async function handleWorkersChange(nextWorkers: number) {
    if (!settings || savingSettings || nextWorkers === settings.workers) return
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

  async function handleProtectedChange(nextProtected: boolean) {
    if (!settings || savingSettings || nextProtected === settings.allow_protected) return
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

  async function handleQualityChange(value: string) {
    const option = VIDEO_QUALITY_OPTIONS.find((item) => item.value === value)
    if (!settings || savingSettings || !option || option.value === settings.video_quality) return
    setSavingQuality(true)
    try {
      const saved = await api.saveSettings({ video_quality: option.value })
      setSettings(saved)
      toast.success(`视频下载画质已设为「${option.label}」`)
    } catch (err) {
      toast.error((err as Error).message)
    } finally {
      setSavingQuality(false)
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

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <PanelHeader
        title="设置"
        description="管理 Telegram 账号与 API 凭据、下载并发与画质、受保护内容及界面外观，修改后实时生效。"
        actions={
          onOpenSync && (
            <Button type="button" variant="outline" size="sm" onClick={onOpenSync}>
              <IconClockPlay data-icon="inline-start" />
              收藏夹自动同步
              <IconArrowRight data-icon="inline-end" />
            </Button>
          )
        }
      />

      <ScrollArea className="min-h-0 flex-1">
        <div className="mx-auto flex w-full max-w-3xl flex-col gap-5 px-4 py-4 sm:px-6 sm:py-5 sm:pr-7">
          {loadError && (
            <Alert variant="destructive" className="rounded-xl">
              <AlertDescription>{loadError}</AlertDescription>
            </Alert>
          )}

          {loading ? (
            <div className="flex flex-col gap-4">
              <Skeleton className="h-44 w-full rounded-2xl" />
              <Skeleton className="h-56 w-full rounded-2xl" />
              <Skeleton className="h-48 w-full rounded-2xl" />
            </div>
          ) : (
            <>
              <Card className="gap-0 rounded-2xl border-0 bg-card py-0 shadow-[0_1px_2px_rgba(0,0,0,0.03)] ring-1 ring-border/80">
                <CardHeader className="px-6 pt-5 pb-2">
                  <CardTitle className="text-sm font-semibold">Telegram 账号</CardTitle>
                  <CardDescription className="text-xs">当前登录的 Telegram 会话。</CardDescription>
                </CardHeader>
                <CardContent className="flex flex-col gap-4 px-6 py-4">
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-muted/35 p-3.5 ring-1 ring-border/60">
                    <div className="flex items-center gap-3">
                      <AccountAvatar name={accountName} src={accountAvatar} size="lg" />
                      <div className="flex flex-col gap-0.5">
                        <span className="text-sm font-semibold text-foreground">{accountName}</span>
                        <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
                          <span className="size-1.5 rounded-full bg-success" />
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
                </CardContent>
              </Card>

              <Card className="gap-0 rounded-2xl border-0 bg-card py-0 shadow-[0_1px_2px_rgba(0,0,0,0.03)] ring-1 ring-border/80">
                <CardHeader className="px-6 pt-5 pb-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <span className="flex size-8 items-center justify-center rounded-xl bg-primary/10 text-primary">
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
                        className="rounded-full font-normal"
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
                      <Alert variant="destructive" className="rounded-xl">
                        <AlertDescription>{apiError}</AlertDescription>
                      </Alert>
                    )}

                    <FieldGroup className="grid gap-4 sm:grid-cols-2">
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
                          className="h-9 rounded-xl bg-background/70 font-mono text-sm"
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
                                ? `已配置（${settings.api_hash_preview}），留空保留`
                                : "输入 32 位十六进制字符串"
                            }
                            className="h-9 rounded-xl bg-background/70 pr-10 font-mono text-sm"
                          />
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-sm"
                            aria-label={hashVisible ? "隐藏 API Hash" : "显示 API Hash"}
                            onClick={() => setHashVisible((prev) => !prev)}
                            className="absolute right-1 text-muted-foreground hover:text-foreground"
                          >
                            {hashVisible ? <IconEyeOff /> : <IconEye />}
                          </Button>
                        </div>
                      </Field>
                    </FieldGroup>

                    <p className="text-xs text-muted-foreground">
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
                    </p>
                  </CardContent>

                  <CardFooter className="justify-end border-t border-border/60 bg-muted/25 px-6 py-3.5">
                    <Button
                      type="submit"
                      size="sm"
                      disabled={
                        savingSettings ||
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

              <Card className="gap-0 rounded-2xl border-0 bg-card py-0 shadow-[0_1px_2px_rgba(0,0,0,0.03)] ring-1 ring-border/80">
                <CardHeader className="px-6 pt-5 pb-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <span className="flex size-8 items-center justify-center rounded-xl bg-primary/10 text-primary">
                        <IconCpu className="size-4" />
                      </span>
                      <div>
                        <CardTitle className="text-sm font-semibold">下载引擎与内容策略</CardTitle>
                        <CardDescription className="text-xs">
                          MTProto 下载并发数、视频画质偏好与受保护内容读取策略，调整后动态生效。
                        </CardDescription>
                      </div>
                    </div>
                    {(savingWorkers || savingProtected || savingQuality) && (
                      <Spinner className="text-muted-foreground" />
                    )}
                  </div>
                </CardHeader>

                <CardContent className="flex flex-col gap-5 px-6 py-4">
                  <div className="flex flex-col gap-2.5">
                    <span className="text-xs font-medium text-foreground">并发下载任务数</span>
                    <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4" role="radiogroup" aria-label="下载并发数">
                      {WORKER_OPTIONS.map((item) => {
                        const active = (settings?.workers ?? 2) === item.value
                        return (
                          <button
                            key={item.value}
                            type="button"
                            role="radio"
                            aria-checked={active}
                            disabled={savingSettings}
                            onClick={() => void handleWorkersChange(item.value)}
                            className={cn(
                              "flex flex-col gap-1 rounded-xl p-3 text-left transition-all outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60",
                              active
                                ? "bg-primary/8 ring-1.5 ring-primary"
                                : "bg-muted/35 ring-1 ring-border/75 hover:bg-muted/65"
                            )}
                          >
                            <div className="flex items-center justify-between gap-1">
                              <span
                                className={cn(
                                  "text-sm font-semibold tabular-nums",
                                  active ? "text-primary" : "text-foreground"
                                )}
                              >
                                {item.label}
                              </span>
                              <span
                                className={cn(
                                  "rounded-md px-1.5 py-0.5 text-[10px] font-medium",
                                  active
                                    ? "bg-primary/14 text-primary"
                                    : "bg-background/80 text-muted-foreground"
                                )}
                              >
                                {item.tag}
                              </span>
                            </div>
                            <span className="text-[11px] leading-snug text-muted-foreground">
                              {item.hint}
                            </span>
                          </button>
                        )
                      })}
                    </div>
                  </div>

                  <Separator className="opacity-70" />

                  <Field data-disabled={!settings || savingSettings}>
                    <FieldLabel id="video-quality-label">视频下载画质</FieldLabel>
                    <ToggleGroup
                      type="single"
                      variant="outline"
                      size="sm"
                      aria-labelledby="video-quality-label"
                      aria-describedby="video-quality-description"
                      value={settings?.video_quality ?? "original"}
                      disabled={!settings || savingSettings}
                      onValueChange={(value) => void handleQualityChange(value)}
                      className="max-w-full flex-wrap"
                    >
                      {VIDEO_QUALITY_OPTIONS.map(({ value, label }) => (
                        <ToggleGroupItem key={value} value={value}>
                          {label}
                        </ToggleGroupItem>
                      ))}
                    </ToggleGroup>
                    <FieldDescription id="video-quality-description" className="text-xs">
                      默认下载消息主文件。最高可用选择分辨率最高的版本；指定档位优先选不超过该档位的最高版本，均超过时选最接近的版本。只选择 Telegram 已提供的版本，不转码，不影响已入队任务或已有同步进度。
                    </FieldDescription>
                  </Field>

                  <Separator className="opacity-70" />

                  <div className="flex flex-col gap-2.5">
                    <div className="flex items-center justify-between gap-4">
                      <div className="flex items-center gap-2.5">
                        <span
                          className={cn(
                            "flex size-8 shrink-0 items-center justify-center rounded-xl",
                            settings?.allow_protected
                              ? "bg-success/12 text-success"
                              : "bg-muted text-muted-foreground"
                          )}
                        >
                          {settings?.allow_protected ? (
                            <IconShieldCheck className="size-4" />
                          ) : (
                            <IconShieldLock className="size-4" />
                          )}
                        </span>
                        <div className="flex flex-col gap-0.5">
                          <label
                            htmlFor="allow-protected"
                            className="text-sm font-medium text-foreground"
                          >
                            允许下载受保护内容
                          </label>
                          <span className="text-xs text-muted-foreground">
                            针对开启内容保护（禁止转发与保存）的频道或群组中的视频
                          </span>
                        </div>
                      </div>
                      <Switch
                        id="allow-protected"
                        checked={Boolean(settings?.allow_protected)}
                        disabled={savingSettings}
                        onCheckedChange={(checked) => void handleProtectedChange(checked)}
                      />
                    </div>
                    <p className="pl-[42px] text-xs leading-relaxed text-muted-foreground">
                      {settings?.allow_protected
                        ? "允许下载受保护内容时，使用当前账号可读取的受保护视频均可加入队列。付费媒体和阅后即焚媒体仍然不可下载。"
                        : "禁止下载受保护内容时，此类视频无法加入队列。仅下载自己有权保存的内容。"}
                    </p>
                  </div>
                </CardContent>
              </Card>

              <Card className="gap-0 rounded-2xl border-0 bg-card py-0 shadow-[0_1px_2px_rgba(0,0,0,0.03)] ring-1 ring-border/80">
                <CardHeader className="px-6 pt-5 pb-2">
                  <div className="flex items-center gap-2.5">
                    <span className="flex size-8 items-center justify-center rounded-xl bg-primary/10 text-primary">
                      <IconPalette className="size-4" />
                    </span>
                    <div>
                      <CardTitle className="text-sm font-semibold">外观主题</CardTitle>
                      <CardDescription className="text-xs">
                        选择界面配色模式，偏好仅保存在当前浏览器。
                      </CardDescription>
                    </div>
                  </div>
                </CardHeader>
                <CardContent className="px-6 py-4">
                  <div className="grid grid-cols-3 gap-3" role="radiogroup" aria-label="外观主题">
                    {THEME_OPTIONS.map((option) => {
                      const Icon = option.icon
                      const active = theme === option.value
                      return (
                        <button
                          key={option.value}
                          type="button"
                          role="radio"
                          aria-checked={active}
                          onClick={() => setTheme(option.value)}
                          className={cn(
                            "flex flex-col gap-2.5 rounded-xl p-2.5 text-left transition-all outline-none focus-visible:ring-2 focus-visible:ring-ring",
                            active
                              ? "bg-primary/8 ring-1.5 ring-primary"
                              : "bg-muted/30 ring-1 ring-border/75 hover:bg-muted/60"
                          )}
                        >
                          <div
                            aria-hidden
                            className={cn(
                              "flex h-14 w-full flex-col justify-between overflow-hidden rounded-lg border p-2",
                              option.surface
                            )}
                          >
                            <div className={cn("h-2.5 w-10 rounded-full", option.accent)} />
                            <div className={cn("flex flex-col gap-1 rounded-md border p-1.5", option.bar)}>
                              <div className={cn("h-1.5 w-3/4 rounded-full opacity-75", option.line)} />
                              <div className={cn("h-1.5 w-1/2 rounded-full opacity-50", option.line)} />
                            </div>
                          </div>
                          <div className="flex items-center justify-between px-0.5">
                            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-foreground">
                              <Icon className="size-3.5" />
                              {option.label}
                            </span>
                            {active && (
                              <span className="flex size-4 items-center justify-center rounded-full bg-primary text-primary-foreground">
                                <IconCheck className="size-2.5" stroke={3} />
                              </span>
                            )}
                          </div>
                        </button>
                      )
                    })}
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
