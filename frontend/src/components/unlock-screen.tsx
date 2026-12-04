import { useState, type FormEvent } from "react"
import {
  IconArrowRight,
  IconEye,
  IconEyeOff,
  IconKey,
  IconShieldLock,
} from "@tabler/icons-react"

import { BrandMark } from "@/components/brand"
import { CenteredScreen } from "@/components/centered-screen"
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
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import { api } from "@/lib/api"

export function UnlockScreen({
  onUnlocked,
  setupRequired = false,
}: {
  onUnlocked: () => void
  setupRequired?: boolean
}) {
  const [key, setKey] = useState("")
  const [confirmation, setConfirmation] = useState("")
  const [visible, setVisible] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    if (!key.trim()) {
      setError("需要填写访问密钥。")
      return
    }
    if (setupRequired && key !== confirmation) {
      setError("两次输入的访问密钥不一致。")
      return
    }
    setSubmitting(true)
    setError(null)
    try {
      if (setupRequired) {
        await api.setupAccess(key, confirmation)
      } else {
        await api.unlock(key)
      }
      setKey("")
      setConfirmation("")
      onUnlocked()
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <CenteredScreen hideBrand>
      <div className="mb-7 flex flex-col items-center gap-3.5 text-center">
        <BrandMark className="size-13 rounded-2xl" />
        <div className="flex flex-col gap-1">
          <h1 className="text-2xl font-semibold tracking-tight text-foreground">
            Telegram Sync
          </h1>
          <p className="text-sm text-muted-foreground">
            自托管 MTProto 媒体下载与收藏夹同步工作台
          </p>
        </div>
      </div>

      <Card className="gap-0 rounded-2xl border-0 bg-card/95 py-0 shadow-[0_1px_2px_rgba(0,0,0,0.04),0_20px_50px_-22px_rgba(15,23,42,0.16)] ring-1 ring-border/85 backdrop-blur-md dark:bg-card/90 dark:shadow-[0_24px_60px_-24px_rgba(0,0,0,0.68)]">
        <CardHeader className="gap-2 px-7 pt-7 pb-1">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <span className="flex size-8 items-center justify-center rounded-xl bg-primary/10 text-primary">
                {setupRequired ? <IconKey className="size-4" /> : <IconShieldLock className="size-4" />}
              </span>
              <CardTitle className="text-base font-semibold tracking-tight">
                {setupRequired ? "设置访问密钥" : "解锁 WebUI 访问"}
              </CardTitle>
            </div>
            <span className="rounded-full bg-muted px-2.5 py-0.5 text-[11px] font-medium text-muted-foreground">
              {setupRequired ? "首次初始化" : "本地会话保护"}
            </span>
          </div>
          <CardDescription className="text-xs leading-relaxed">
            {setupRequired
              ? "服务尚未设置访问密钥，完成设置后才能使用。密钥无字符数限制，但不能为空。"
              : "输入访问密钥以验证当前浏览器会话。"}
          </CardDescription>
        </CardHeader>

        <form onSubmit={handleSubmit}>
          <CardContent className="flex flex-col gap-4 px-7 py-5">
            {error && (
              <Alert variant="destructive" className="rounded-xl">
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            )}

            <FieldGroup className="gap-4">
              <Field data-invalid={Boolean(error) || undefined}>
                <FieldLabel htmlFor="access-key">访问密钥</FieldLabel>
                <div className="relative flex items-center">
                  <Input
                    id="access-key"
                    type={visible ? "text" : "password"}
                    value={key}
                    onChange={(event) => {
                      setKey(event.target.value)
                      if (error) setError(null)
                    }}
                    autoComplete={setupRequired ? "new-password" : "current-password"}
                    autoFocus
                    placeholder={setupRequired ? "设置非空访问密钥" : "输入访问密钥"}
                    aria-invalid={Boolean(error) || undefined}
                    className="h-10 rounded-xl bg-background/70 pr-10 font-mono text-sm"
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label={visible ? "隐藏密钥" : "显示密钥"}
                    onClick={() => setVisible((prev) => !prev)}
                    className="absolute right-1.5 text-muted-foreground hover:text-foreground"
                  >
                    {visible ? <IconEyeOff /> : <IconEye />}
                  </Button>
                </div>
                <FieldDescription className="text-xs">
                  {setupRequired
                    ? "密钥以加盐哈希形式保存在服务端，重启后仍然生效，不保存明文。"
                    : "仅在本地浏览器写入 HttpOnly Cookie，锁定不会停止后台下载。"}
                </FieldDescription>
              </Field>

              {setupRequired && (
                <Field data-invalid={Boolean(error) || undefined}>
                  <FieldLabel htmlFor="access-key-confirmation">确认访问密钥</FieldLabel>
                  <Input
                    id="access-key-confirmation"
                    type={visible ? "text" : "password"}
                    value={confirmation}
                    onChange={(event) => {
                      setConfirmation(event.target.value)
                      if (error) setError(null)
                    }}
                    autoComplete="new-password"
                    placeholder="再次输入相同密钥"
                    aria-invalid={Boolean(error) || undefined}
                    className="h-10 rounded-xl bg-background/70 font-mono text-sm"
                  />
                  <FieldDescription className="text-xs">
                    首次设置由最先完成提交的访问者生效；初始化应在可信局域网内完成。
                  </FieldDescription>
                </Field>
              )}
            </FieldGroup>
          </CardContent>

          <CardFooter className="border-t border-border/60 bg-muted/25 px-7 py-4">
            <Button
              type="submit"
              disabled={submitting || !key.trim() || (setupRequired && !confirmation)}
              className="h-10 w-full rounded-xl font-medium"
            >
              {submitting && <Spinner data-icon="inline-start" />}
              {submitting
                ? setupRequired
                  ? "正在保存"
                  : "正在验证"
                : setupRequired
                  ? "保存并继续"
                  : "解锁并进入"}
              {!submitting && <IconArrowRight data-icon="inline-end" />}
            </Button>
          </CardFooter>
        </form>
      </Card>
    </CenteredScreen>
  )
}
