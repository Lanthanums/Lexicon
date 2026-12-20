import * as React from "react"
import type { VariantProps } from "class-variance-authority"

import { cn } from "@/components/ui/classNames"
import { BUTTON_DEFAULTS, buttonVariants } from "./button-variants"

function Button({
  className,
  variant = BUTTON_DEFAULTS.variant,
  size = BUTTON_DEFAULTS.size,
  ...props
}: React.ComponentProps<"button"> & VariantProps<typeof buttonVariants>) {
  return (
    <button
      data-slot="button"
      data-variant={variant}
      data-size={size}
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  )
}

export { Button }
