import { Avatar, AvatarBadge, AvatarFallback, AvatarImage } from "@/components/ui/avatar"

function initials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return "TG"
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase()
  return (parts[0][0] + parts[1][0]).toUpperCase()
}

export function AccountAvatar({ name, src, size = "default" }: {
  name: string
  src?: string
  size?: "default" | "lg"
}) {
  return (
    <Avatar size={size} aria-hidden="true" className={size === "lg" ? "text-sm leading-normal" : "text-xs leading-normal"}>
      {src && <AvatarImage key={src} src={src} alt="" />}
      <AvatarFallback className="bg-primary/12 text-inherit font-medium text-primary">
        {initials(name)}
      </AvatarFallback>
      <AvatarBadge className="bg-success" />
    </Avatar>
  )
}
