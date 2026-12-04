const UNITS = ["B", "KB", "MB", "GB", "TB"]

export function formatBytes(value: number) {
  let size = value
  let unit = 0
  while (size >= 1024 && unit < UNITS.length - 1) {
    size /= 1024
    unit += 1
  }
  const digits = unit === 0 || size >= 100 ? 0 : size >= 10 ? 1 : 2
  return `${size.toFixed(digits)} ${UNITS[unit]}`
}

export function formatDuration(seconds: number) {
  if (!Number.isFinite(seconds) || seconds < 0) return ""
  if (seconds < 60) return `${Math.max(1, Math.round(seconds))} 秒`
  if (seconds < 3600) return `${Math.round(seconds / 60)} 分钟`
  const hours = Math.floor(seconds / 3600)
  const minutes = Math.round((seconds % 3600) / 60)
  return minutes ? `${hours} 小时 ${minutes} 分钟` : `${hours} 小时`
}

const dateFormat = new Intl.DateTimeFormat("zh-CN", {
  month: "numeric",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
})
const fullDateFormat = new Intl.DateTimeFormat("zh-CN", {
  year: "numeric",
  month: "numeric",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
})

export function formatDate(value: Date) {
  const sameYear = value.getFullYear() === new Date().getFullYear()
  return (sameYear ? dateFormat : fullDateFormat).format(value)
}

export function fileExtension(filename: string) {
  const dot = filename.lastIndexOf(".")
  return dot > 0 ? filename.slice(dot + 1).toUpperCase() : "FILE"
}

const VIDEO_EXTENSIONS = new Set(["MP4", "WEBM", "MOV", "MKV", "AVI", "MPEG", "3GP", "OGV", "FLV"])
const PHOTO_EXTENSIONS = new Set(["JPG", "JPEG", "PNG", "WEBP", "GIF", "HEIC", "HEIF", "BMP", "TIFF", "AVIF"])

// Queue jobs only store the filename, so the attachment kind is inferred from its extension.
export function fileKind(filename: string) {
  const extension = fileExtension(filename)
  if (VIDEO_EXTENSIONS.has(extension)) return "video"
  if (PHOTO_EXTENSIONS.has(extension)) return "photo"
  return "file"
}

// Display form of a t.me link without the scheme.
export function shortLink(url: string) {
  return url.replace(/^https?:\/\//i, "")
}

const LINK = /(?:https?:\/\/)?(?:t\.me|telegram\.me)\/[^\s<>[\]"'，。；、]+/gi

export function extractLinks(text: string) {
  const found = text.match(LINK) ?? []
  return [...new Set(found.map((link) => link.replace(/[.,;:!?)\]}]+$/, "")))]
}
