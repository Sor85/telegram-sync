import { useEffect, useState, type FormEvent } from "react"
import {
  IconArrowLeft,
  IconArrowRight,
  IconCheck,
  IconExternalLink,
  IconEye,
  IconEyeOff,
  IconLock,
  IconSettings,
} from "@tabler/icons-react"
import { AnimatePresence, motion } from "motion/react"
import { toast } from "sonner"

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
import { api, type TelegramStatus, type TelegramStep } from "@/lib/api"
import { cn } from "@/lib/utils"

type WizardStep = Exclude<TelegramStep, "ready">

const STEPS: { id: WizardStep; label: string }[] = [
  { id: "unconfigured", label: "API 凭据" },
  { id: "phone", label: "手机号" },
  { id: "code", label: "验证码" },
  { id: "password", label: "两步验证" },
]

export function TelegramAuthScreen({
  status,
  onStatusChange,
  onLock,
}: {
  status: TelegramStatus
  onStatusChange: (next: TelegramStatus) => void
  onLock: () => void
}) {
  const [editingApi, setEditingApi] = useState(false)
  const [apiId, setApiId] = useState("")
  const [apiHash, setApiHash] = useState("")
  const [hashPreview, setHashPreview] = useState("")
  const [hashVisible, setHashVisible] = useState(false)

  const [phone, setPhone] = useState("")
  const [code, setCode] = useState("")
  const [password, setPassword] = useState("")
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const activeStep: WizardStep =
    editingApi ? "unconfigured" : (status.step as WizardStep)

  useEffect(() => {
    if (activeStep !== "unconfigured") return
    let alive = true
    api
      .settings()
      .then((data) => {
        if (!alive) return
        if (data.api_id) setApiId(String(data.api_id))
        setHashPreview(data.api_hash_preview)
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [activeStep])

  const lockButton = (
    <Button variant="ghost" size="sm" onClick={onLock}>
      <IconLock data-icon="inline-start" />
      锁定
    </Button>
  )

  async function handleSaveApi(event: FormEvent) {
    event.preventDefault()
    const trimmedId = apiId.trim()
    const trimmedHash = apiHash.trim()
    if (!trimmedId) {
      setError("需要填写 API ID。")
      return
    }
    if (!trimmedHash && !hashPreview) {
      setError("需要填写 32 位 API Hash。")
      return
    }
    setSubmitting(true)
    setError(null)
    try {
      const saved = await api.saveSettings({
        api_id: trimmedId,
        ...(trimmedHash ? { api_hash: trimmedHash } : {}),
      })
      setApiHash("")
      setHashPreview(saved.api_hash_preview)
      setEditingApi(false)
      toast.success("Telegram API 凭据已保存")
      onStatusChange(saved.telegram)
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setSubmitting(false)
    }
  }

  async function handleSendCode(event: FormEvent) {
    event.preventDefault()
    const value = phone.trim().replace(/\s+/g, "")
    if (!value) {
      setError("需要输入带国际区号的手机号。")
      return
    }
    setSubmitting(true)
    setError(null)
    try {
      const next = await api.sendCode(value)
      setCode("")
      onStatusChange(next)
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setSubmitting(false)
    }
  }

  async function handleSignIn(event: FormEvent) {
    event.preventDefault()
    const digits = code.replace(/\D/g, "")
    if (digits.length < 4) {
      setError("验证码格式不正确。")
      return
    }
    setSubmitting(true)
    setError(null)
    try {
      const next = await api.signIn(digits)
      if (next.step === "ready") {
        const full = await api.telegram()
        onStatusChange(full)
      } else {
        setPassword("")
        onStatusChange(next)
      }
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setSubmitting(false)
    }
  }

  async function handlePassword(event: FormEvent) {
    event.preventDefault()
    if (!password) {
      setError("需要输入两步验证密码。")
      return
    }
    setSubmitting(true)
    setError(null)
    try {
      const next = await api.password(password)
      setPassword("")
      if (next.step === "ready") {
        const full = await api.telegram()
        onStatusChange(full)
      } else {
        onStatusChange(next)
      }
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setSubmitting(false)
    }
  }

  const currentIndex = STEPS.findIndex((step) => step.id === activeStep)

  return (
    <CenteredScreen actions={lockButton}>
      <div className="mb-5 flex flex-col gap-3">
        <div className="flex items-center justify-between gap-2 px-1">
          {STEPS.map((step, index) => {
            const done = index < currentIndex
            const current = index === currentIndex
            return (
              <div key={step.id} className="flex flex-1 items-center gap-2 last:flex-none">
                <div className="flex items-center gap-1.5">
                  <span
                    className={cn(
                      "flex size-5 shrink-0 items-center justify-center rounded-full text-[11px] font-medium transition-colors tabular-nums",
                      current && "bg-primary text-primary-foreground",
                      done && "bg-primary/15 text-primary",
                      !current && !done && "bg-muted text-muted-foreground"
                    )}
                  >
                    {done ? <IconCheck className="size-3" /> : index + 1}
                  </span>
                  <span
                    className={cn(
                      "hidden text-xs sm:inline",
                      current ? "font-medium text-foreground" : "text-muted-foreground"
                    )}
                  >
                    {step.label}
                  </span>
                </div>
                {index < STEPS.length - 1 && (
                  <div
                    className={cn(
                      "h-px flex-1 transition-colors",
                      done ? "bg-primary/40" : "bg-border"
                    )}
                  />
                )}
              </div>
            )
          })}
        </div>
      </div>

      <Card className="rounded-2xl border-0 shadow-[0_1px_2px_rgba(0,0,0,0.04),0_16px_40px_-16px_rgba(0,0,0,0.12)] ring-1 ring-border/80 dark:shadow-[0_20px_50px_-20px_rgba(0,0,0,0.6)]">
        <CardHeader className="gap-1.5 px-6 pt-6 pb-2">
          <CardTitle className="text-base font-semibold tracking-tight">
            {activeStep === "unconfigured" && "配置 Telegram API 凭据"}
            {activeStep === "phone" && "登录 Telegram 账号"}
            {activeStep === "code" && "输入登录验证码"}
            {activeStep === "password" && "验证两步密码"}
          </CardTitle>
          <CardDescription>
            {activeStep === "unconfigured" &&
              "在 my.telegram.org 的 API development tools 创建应用后填入凭据，保存至本地数据目录并立即生效。"}
            {activeStep === "phone" &&
              "通过个人 MTProto 会话直接下载，会话文件仅保存在部署机本地。"}
            {activeStep === "code" &&
              "Telegram 已向该账号的已登录客户端或短信发送验证码。"}
            {activeStep === "password" &&
              "当前账号启用了云端两步验证，需要验证密码完成登录。"}
          </CardDescription>
        </CardHeader>

        <AnimatePresence mode="wait" initial={false}>
          {activeStep === "unconfigured" && (
            <motion.form
              key="unconfigured"
              initial={{ opacity: 0, x: 10 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -10 }}
              transition={{ duration: 0.18 }}
              onSubmit={handleSaveApi}
            >
              <CardContent className="flex flex-col gap-4 px-6 py-4">
                {error && (
                  <Alert variant="destructive">
                    <AlertDescription>{error}</AlertDescription>
                  </Alert>
                )}

                <FieldGroup>
                  <Field data-invalid={Boolean(error) || undefined}>
                    <FieldLabel htmlFor="wizard-api-id">API ID</FieldLabel>
                    <Input
                      id="wizard-api-id"
                      type="text"
                      inputMode="numeric"
                      value={apiId}
                      onChange={(event) => {
                        setApiId(event.target.value.replace(/\D/g, ""))
                        if (error) setError(null)
                      }}
                      autoFocus
                      placeholder="例如 12345678"
                      className="h-10 rounded-xl font-mono text-sm"
                    />
                  </Field>

                  <Field data-invalid={Boolean(error) || undefined}>
                    <FieldLabel htmlFor="wizard-api-hash">API Hash</FieldLabel>
                    <div className="relative flex items-center">
                      <Input
                        id="wizard-api-hash"
                        type={hashVisible ? "text" : "password"}
                        value={apiHash}
                        onChange={(event) => {
                          setApiHash(event.target.value)
                          if (error) setError(null)
                        }}
                        placeholder={
                          hashPreview
                            ? `已配置（${hashPreview}），留空保持不变`
                            : "32 位十六进制字符串"
                        }
                        className="h-10 rounded-xl pr-10 font-mono text-sm"
                      />
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        aria-label={hashVisible ? "隐藏 API Hash" : "显示 API Hash"}
                        onClick={() => setHashVisible((prev) => !prev)}
                        className="absolute right-1.5 text-muted-foreground"
                      >
                        {hashVisible ? <IconEyeOff /> : <IconEye />}
                      </Button>
                    </div>
                    <FieldDescription>
                      <a
                        href="https://my.telegram.org"
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-primary underline-offset-4 hover:underline"
                      >
                        前往 my.telegram.org 获取
                        <IconExternalLink className="size-3" />
                      </a>
                    </FieldDescription>
                  </Field>
                </FieldGroup>
              </CardContent>

              <CardFooter className="gap-2 bg-transparent px-6 pt-2 pb-6">
                {editingApi && status.step !== "unconfigured" && (
                  <Button
                    type="button"
                    variant="outline"
                    className="h-10 rounded-xl"
                    onClick={() => {
                      setError(null)
                      setEditingApi(false)
                    }}
                  >
                    返回
                  </Button>
                )}
                <Button
                  type="submit"
                  disabled={submitting || !apiId.trim() || (!apiHash.trim() && !hashPreview)}
                  className="h-10 flex-1 rounded-xl"
                >
                  {submitting && <Spinner data-icon="inline-start" />}
                  {submitting ? "正在保存" : "保存并继续"}
                  {!submitting && <IconArrowRight data-icon="inline-end" />}
                </Button>
              </CardFooter>
            </motion.form>
          )}

          {activeStep === "phone" && (
            <motion.form
              key="phone"
              initial={{ opacity: 0, x: 10 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -10 }}
              transition={{ duration: 0.18 }}
              onSubmit={handleSendCode}
            >
              <CardContent className="flex flex-col gap-4 px-6 py-4">
                {error && (
                  <Alert variant="destructive">
                    <AlertDescription>{error}</AlertDescription>
                  </Alert>
                )}
                <FieldGroup>
                  <Field data-invalid={Boolean(error) || undefined}>
                    <FieldLabel htmlFor="tg-phone">手机号（含国际区号）</FieldLabel>
                    <Input
                      id="tg-phone"
                      type="tel"
                      inputMode="tel"
                      value={phone}
                      onChange={(event) => {
                        setPhone(event.target.value)
                        if (error) setError(null)
                      }}
                      autoComplete="tel"
                      autoFocus
                      placeholder="+8613800000000"
                      aria-invalid={Boolean(error) || undefined}
                      className="h-10 rounded-xl font-mono text-sm"
                    />
                    <FieldDescription>必须以 + 和国际区号开头，不含空格或连字符。</FieldDescription>
                  </Field>
                </FieldGroup>
              </CardContent>
              <CardFooter className="gap-2 bg-transparent px-6 pt-2 pb-6">
                <Button
                  type="button"
                  variant="outline"
                  className="h-10 rounded-xl"
                  onClick={() => {
                    setError(null)
                    setEditingApi(true)
                  }}
                >
                  <IconSettings data-icon="inline-start" />
                  API 凭据
                </Button>
                <Button
                  type="submit"
                  disabled={submitting || !phone.trim()}
                  className="h-10 flex-1 rounded-xl"
                >
                  {submitting && <Spinner data-icon="inline-start" />}
                  {submitting ? "正在发送" : "发送验证码"}
                  {!submitting && <IconArrowRight data-icon="inline-end" />}
                </Button>
              </CardFooter>
            </motion.form>
          )}

          {activeStep === "code" && (
            <motion.form
              key="code"
              initial={{ opacity: 0, x: 10 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -10 }}
              transition={{ duration: 0.18 }}
              onSubmit={handleSignIn}
            >
              <CardContent className="flex flex-col gap-4 px-6 py-4">
                {error && (
                  <Alert variant="destructive">
                    <AlertDescription>{error}</AlertDescription>
                  </Alert>
                )}
                <FieldGroup>
                  <Field data-invalid={Boolean(error) || undefined}>
                    <FieldLabel htmlFor="tg-code">数字验证码</FieldLabel>
                    <Input
                      id="tg-code"
                      type="text"
                      inputMode="numeric"
                      value={code}
                      onChange={(event) => {
                        setCode(event.target.value.replace(/\D/g, "").slice(0, 10))
                        if (error) setError(null)
                      }}
                      autoComplete="one-time-code"
                      autoFocus
                      placeholder="输入收到的验证码"
                      aria-invalid={Boolean(error) || undefined}
                      className="h-11 rounded-xl font-mono text-base tracking-[0.28em]"
                    />
                    <FieldDescription>
                      验证码超时后可返回上一步重新获取。
                    </FieldDescription>
                  </Field>
                </FieldGroup>
              </CardContent>
              <CardFooter className="gap-2 bg-transparent px-6 pt-2 pb-6">
                <Button
                  type="button"
                  variant="outline"
                  className="h-10 rounded-xl"
                  onClick={() => {
                    setError(null)
                    onStatusChange({ step: "phone" })
                  }}
                >
                  <IconArrowLeft data-icon="inline-start" />
                  重填号码
                </Button>
                <Button
                  type="submit"
                  disabled={submitting || code.length < 4}
                  className="h-10 flex-1 rounded-xl"
                >
                  {submitting && <Spinner data-icon="inline-start" />}
                  {submitting ? "正在登录" : "验证登录"}
                </Button>
              </CardFooter>
            </motion.form>
          )}

          {activeStep === "password" && (
            <motion.form
              key="password"
              initial={{ opacity: 0, x: 10 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -10 }}
              transition={{ duration: 0.18 }}
              onSubmit={handlePassword}
            >
              <CardContent className="flex flex-col gap-4 px-6 py-4">
                {error && (
                  <Alert variant="destructive">
                    <AlertDescription>{error}</AlertDescription>
                  </Alert>
                )}
                <FieldGroup>
                  <Field data-invalid={Boolean(error) || undefined}>
                    <FieldLabel htmlFor="tg-password">两步验证密码</FieldLabel>
                    <Input
                      id="tg-password"
                      type="password"
                      value={password}
                      onChange={(event) => {
                        setPassword(event.target.value)
                        if (error) setError(null)
                      }}
                      autoComplete="current-password"
                      autoFocus
                      placeholder="输入 Telegram 云端密码"
                      aria-invalid={Boolean(error) || undefined}
                      className="h-10 rounded-xl"
                    />
                    <FieldDescription>密码仅用于当次验证，不会被保存。</FieldDescription>
                  </Field>
                </FieldGroup>
              </CardContent>
              <CardFooter className="gap-2 bg-transparent px-6 pt-2 pb-6">
                <Button
                  type="button"
                  variant="outline"
                  className="h-10 rounded-xl"
                  onClick={() => {
                    setError(null)
                    onStatusChange({ step: "phone" })
                  }}
                >
                  <IconArrowLeft data-icon="inline-start" />
                  重新开始
                </Button>
                <Button
                  type="submit"
                  disabled={submitting || !password}
                  className="h-10 flex-1 rounded-xl"
                >
                  {submitting && <Spinner data-icon="inline-start" />}
                  {submitting ? "正在验证" : "完成登录"}
                </Button>
              </CardFooter>
            </motion.form>
          )}
        </AnimatePresence>
      </Card>
    </CenteredScreen>
  )
}
