import { useState, type FormEvent } from "react"
import { IconArrowRight, IconEye, IconEyeOff } from "@tabler/icons-react"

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
    <CenteredScreen>
      <div className="mb-6 flex flex-col items-center gap-3 text-center">
        <BrandMark className="size-12 rounded-2xl" />
        <div className="flex flex-col gap-1">
          <h1 className="text-xl font-semibold tracking-tight text-foreground">
            Telegram Sync
          </h1>
          <p className="text-sm text-muted-foreground">
            自托管 MTProto 视频同步工作台
          </p>
        </div>
      </div>

      <Card className="rounded-2xl border-0 shadow-[0_1px_2px_rgba(0,0,0,0.04),0_16px_40px_-16px_rgba(0,0,0,0.12)] ring-1 ring-border/80 dark:shadow-[0_20px_50px_-20px_rgba(0,0,0,0.6)]">
        <CardHeader className="gap-1 px-6 pt-6 pb-2">
          <CardTitle className="text-base font-semibold tracking-tight">
            {setupRequired ? "设置访问密钥" : "解锁访问"}
          </CardTitle>
          <CardDescription>
            {setupRequired
              ? "服务尚未设置访问密钥，完成设置后才能使用。密钥无字符数限制，但不能为空。"
              : "输入访问密钥以验证当前浏览器会话。"}
          </CardDescription>
        </CardHeader>

        <form onSubmit={handleSubmit}>
          <CardContent className="flex flex-col gap-4 px-6 py-4">
            {error && (
              <Alert variant="destructive">
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            )}

            <FieldGroup>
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
                    className="h-10 rounded-xl pr-10 font-mono text-sm"
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label={visible ? "隐藏密钥" : "显示密钥"}
                    onClick={() => setVisible((prev) => !prev)}
                    className="absolute right-1.5 text-muted-foreground"
                  >
                    {visible ? <IconEyeOff /> : <IconEye />}
                  </Button>
                </div>
                <FieldDescription>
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
                    className="h-10 rounded-xl font-mono text-sm"
                  />
                  <FieldDescription>
                    首次设置由最先完成提交的访问者生效；初始化应在可信局域网内完成。
                  </FieldDescription>
                </Field>
              )}
            </FieldGroup>
          </CardContent>

          <CardFooter className="bg-transparent px-6 pt-2 pb-6">
            <Button
              type="submit"
              disabled={submitting || !key.trim() || (setupRequired && !confirmation)}
              className="h-10 w-full rounded-xl"
            >
              {submitting ? (
                <Spinner data-icon="inline-start" />
              ) : null}
              {submitting ? (setupRequired ? "正在保存" : "正在验证") : (setupRequired ? "保存并继续" : "继续")}
              {!submitting && <IconArrowRight data-icon="inline-end" />}
            </Button>
          </CardFooter>
        </form>
      </Card>
    </CenteredScreen>
  )
}
