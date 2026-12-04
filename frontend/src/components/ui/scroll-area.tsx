import * as React from "react"
import { ScrollArea as ScrollAreaPrimitive } from "radix-ui"

import { cn } from "@/lib/utils"

// All spacing rules for custom scrollbars live here: 1px gap to the edge, a
// 16px hit area, a 5px thumb that grows inward to 7px, and ends that stay clear
// of the largest container radius (rounded-2xl).
function ScrollArea({
  className,
  children,
  viewportRef,
  viewportClassName,
  ...props
}: React.ComponentProps<typeof ScrollAreaPrimitive.Root> & {
  viewportRef?: React.Ref<HTMLDivElement>
  viewportClassName?: string
}) {
  return (
    <ScrollAreaPrimitive.Root
      data-slot="scroll-area"
      className={cn("relative overflow-hidden", className)}
      {...props}
    >
      <ScrollAreaPrimitive.Viewport
        ref={viewportRef}
        data-slot="scroll-area-viewport"
        className={cn(
          "size-full rounded-[inherit] outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 [&>div]:block!",
          viewportClassName
        )}
      >
        {children}
      </ScrollAreaPrimitive.Viewport>
      <ScrollBar />
      <ScrollAreaPrimitive.Corner />
    </ScrollAreaPrimitive.Root>
  )
}

function ScrollBar({
  className,
  orientation = "vertical",
  ...props
}: React.ComponentProps<typeof ScrollAreaPrimitive.ScrollAreaScrollbar>) {
  const [dragging, setDragging] = React.useState(false)

  return (
    <ScrollAreaPrimitive.ScrollAreaScrollbar
      data-slot="scroll-area-scrollbar"
      data-orientation={orientation}
      data-dragging={dragging || undefined}
      orientation={orientation}
      onPointerDown={() => setDragging(true)}
      onPointerUp={() => setDragging(false)}
      onPointerCancel={() => setDragging(false)}
      onLostPointerCapture={() => setDragging(false)}
      className={cn(
        "group/scrollbar z-10 flex touch-none select-none data-[state=hidden]:animate-out data-[state=hidden]:fade-out-0 data-[state=visible]:animate-in data-[state=visible]:fade-in-0",
        "data-[orientation=vertical]:my-[calc(var(--radius)*1.8)] data-[orientation=vertical]:w-4 data-[orientation=vertical]:justify-end data-[orientation=vertical]:pr-px",
        "data-[orientation=horizontal]:mx-[calc(var(--radius)*1.8)] data-[orientation=horizontal]:h-4 data-[orientation=horizontal]:flex-col data-[orientation=horizontal]:justify-end data-[orientation=horizontal]:pb-px",
        className
      )}
      {...props}
    >
      <ScrollAreaPrimitive.ScrollAreaThumb
        data-slot="scroll-area-thumb"
        className="relative shrink-0 basis-[5px] rounded-full bg-foreground/20 transition-[flex-basis,background-color] duration-150 group-hover/scrollbar:basis-[7px] group-hover/scrollbar:bg-foreground/35 group-data-dragging/scrollbar:basis-[7px] group-data-dragging/scrollbar:bg-foreground/42"
      />
    </ScrollAreaPrimitive.ScrollAreaScrollbar>
  )
}

export { ScrollArea, ScrollBar }
