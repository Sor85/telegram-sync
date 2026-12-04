import { cn } from "cn"
import { IconLoader } from "@tabler/icons-react"

function Spinner({ className, ...props }: React.ComponentProps<"svg">) {
  return (
    <IconLoader data-slot="spinner" role="status" aria-label="加载中" className={cn("size-4 animate-spin", className)} {...props} />
  )
}

export { Spinner }
