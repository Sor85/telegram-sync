export type TelegramStep = "unconfigured" | "phone" | "code" | "password" | "ready"

export type TelegramStatus = { step: TelegramStep; name?: string; avatar_version?: string }

export type VideoQuality = "original" | "highest" | "1080p" | "720p" | "480p"

export type RuntimeSettings = {
  api_id: number | null
  api_hash_configured: boolean
  api_hash_preview: string
  workers: number
  allow_protected: boolean
  video_quality: VideoQuality
  sources: {
    api: "webui" | "env" | "none"
    workers: "webui" | "env"
  }
}

export type SettingsSaveResult = RuntimeSettings & {
  telegram: TelegramStatus
}

export type MediaKind = "video" | "photo" | "file"

export type SavedKind = MediaKind | "link"

export const MEDIA_KINDS: MediaKind[] = ["video", "photo", "file"]

export const SAVED_KINDS: SavedKind[] = [...MEDIA_KINDS, "link"]

export type SavedItem = {
  id: number
  date: string
  caption: string
  kind: MediaKind | null
  filename: string | null
  size: number | null
  links: string[]
}

export type SavedPage = { items: SavedItem[]; next_before: number | null }

export type SyncSettings = {
  enabled: boolean
  interval: number
  directory: string
  kinds: SavedKind[]
  start: number
  start_note: string
}

export type SyncItemState = "download" | "existing" | "complete" | "queued" | "skipped"

export type SyncSummary = Record<SyncItemState, number> & { time: number }

export type SyncPreview = {
  token: string
  expires: number
  directory: string
  first: boolean
  start: number
  counts: Record<SyncItemState, number> & { repeated: number }
  total: number
  page_size: number
  items: { name: string; size: number | null; state: SyncItemState; detail: string | null }[]
}

export type SyncStatus = {
  settings: SyncSettings
  default_directory: string
  phase: "idle" | "previewing" | "syncing"
  last: SyncSummary | null
  last_error: string | null
  next_run: number | null
  preview_error: string | null
  preview: SyncPreview | null
}

export type JobStatus = "queued" | "downloading" | "complete" | "failed"

export type Job = {
  id: string
  source: string
  filename: string
  size: number
  caption: string
  status: JobStatus
  bytes: number
  error: string | null
  created: number
  result: "existing" | "duplicate" | null
}

export type JobPage = {
  items: Job[]
  has_more: boolean
  counts: Record<JobStatus, number>
}

export type EnqueueResult = {
  added: number
  duplicates: number
  errors: { entry: string | null; error: string }[]
}

export class ApiError extends Error {
  status: number
  code?: string

  constructor(message: string, status: number, code?: string) {
    super(message)
    this.status = status
    this.code = code
  }
}

// The app shell listens for this to return to the unlock screen.
export const UNAUTHORIZED_EVENT = "telegram-sync:unauthorized"

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response
  try {
    response = await fetch(path, { credentials: "same-origin", ...init })
  } catch {
    throw new ApiError("无法连接服务，请检查网络或服务状态。", 0)
  }
  const data = await response.json().catch(() => null)
  if (!response.ok) {
    const message =
      typeof data?.detail === "string" ? data.detail : `请求失败（HTTP ${response.status}）。`
    if (response.status === 401 && path !== "/api/session/unlock") {
      window.dispatchEvent(new Event(UNAUTHORIZED_EVENT))
    }
    throw new ApiError(message, response.status, typeof data?.code === "string" ? data.code : undefined)
  }
  return data as T
}

function post<T>(path: string, body: object = {}) {
  return request<T>(path, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Telegram-Sync": "1" },
    body: JSON.stringify(body),
  })
}

export const api = {
  session: () => request<{ authorized: boolean; setup_required: boolean }>("/api/session"),
  setupAccess: (key: string, confirmation: string) =>
    post<{ authorized: boolean }>("/api/session/setup", { key, confirmation }),
  unlock: (key: string) => post<{ authorized: boolean }>("/api/session/unlock", { key }),
  settings: () => request<RuntimeSettings>("/api/settings"),
  saveSettings: (payload: {
    api_id?: string | number
    api_hash?: string
    workers?: number
    allow_protected?: boolean
    video_quality?: VideoQuality
  }) => post<SettingsSaveResult>("/api/settings", payload),
  telegram: () => request<TelegramStatus>("/api/telegram"),
  telegramAvatarUrl: (version: string) => `/api/telegram/avatar?v=${encodeURIComponent(version)}`,
  logoutTelegram: () => post<TelegramStatus>("/api/telegram/logout"),
  sendCode: (phone: string) => post<TelegramStatus>("/api/telegram/code", { phone }),
  signIn: (code: string) => post<TelegramStatus>("/api/telegram/sign-in", { code }),
  password: (password: string) => post<TelegramStatus>("/api/telegram/password", { password }),
  saved: (before: number, kinds: SavedKind[]) =>
    request<SavedPage>(`/api/saved?before=${before}&kinds=${kinds.join(",")}`),
  sync: (page: number) => request<SyncStatus>(`/api/sync?page=${page}`),
  saveSync: (settings: SyncSettings) => post<SyncSettings>("/api/sync/settings", settings),
  previewSync: () => post<{ phase: "previewing" }>("/api/sync/preview"),
  discardSync: () => post<{ status: "discarded" }>("/api/sync/discard"),
  runSync: (token: string) => post<SyncSummary>("/api/sync/run", { token }),
  jobs: (page: number) => request<JobPage>(`/api/jobs?page=${page}`),
  enqueue: (saved_ids: number[], links: string[], kinds?: MediaKind[]) =>
    post<EnqueueResult>("/api/jobs", { saved_ids, links, kinds }),
  retry: (id: string) => post<{ status: string }>(`/api/jobs/${id}/retry`),
  fileUrl: (id: string) => `/api/jobs/${id}/file`,
}

// The backend accepts at most 20 saved ids and 20 links per request.
// `kinds` limits which attachments are taken from link targets; the backend defaults to videos.
export async function enqueueAll(savedIds: number[], links: string[], kinds?: MediaKind[]) {
  const total: EnqueueResult = { added: 0, duplicates: 0, errors: [] }
  for (let i = 0; i < Math.max(savedIds.length, links.length); i += 20) {
    let result: EnqueueResult
    try {
      result = await api.enqueue(savedIds.slice(i, i + 20), links.slice(i, i + 20), kinds)
    } catch (error) {
      if (total.added || total.duplicates || total.errors.length) {
        total.errors.push({ entry: null, error: (error as Error).message })
        return total
      }
      throw error
    }
    total.added += result.added
    total.duplicates += result.duplicates
    total.errors.push(...result.errors)
    if (result.errors.some((item) => item.entry === null)) break
  }
  return total
}
