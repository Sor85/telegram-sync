import { Avatar, AvatarBadge, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { cn } from "@/lib/utils"

function initials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return "TG"
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase()
  return (parts[0][0] + parts[1][0]).toUpperCase()
}

export function AccountAvatar({
  name,
  src,
  size = "default",
  className,
}: {
  name: string
  src?: string
  size?: "sm" | "default" | "lg"
  className?: string
}) {
  return (
    <Avatar
      size={size}
      aria-hidden="true"
      className={cn(
        "ring-1 ring-border/70",
        size === "lg" ? "text-sm leading-normal" : "text-xs leading-normal",
        className
      )}
    >
      {src && <AvatarImage key={src} src={src} alt="" />}
      <AvatarFallback className="bg-primary/12 text-inherit font-semibold text-primary">
        {initials(name)}
      </AvatarFallback>
      <AvatarBadge className="bg-success ring-2 ring-background" />
    </Avatar>
  )
}
