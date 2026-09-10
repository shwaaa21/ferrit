import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "../../../lib/cn.ts"

const badgeVariants = cva(
  "inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium transition-colors",
  {
    variants: {
      variant: {
        default: "border-transparent bg-[var(--ferrit-accent)] text-white",
        up: "border-transparent bg-[var(--status-up)] text-white",
        down: "border-transparent bg-[var(--status-down)] text-white",
        paused: "border-[var(--ferrit-border)] bg-[var(--ferrit-bg-subtle)] text-[var(--ferrit-fg-muted)]",
        pending: "border-transparent bg-[var(--status-pending)] text-white",
        outline: "text-[var(--ferrit-fg-muted)]",
      },
    },
    defaultVariants: { variant: "default" },
  },
)

export interface BadgeProps extends React.HTMLAttributes<HTMLDivElement>, VariantProps<typeof badgeVariants> {}

export function Badge({ className, variant, ...props }: BadgeProps) {
  return <div className={cn(badgeVariants({ variant }), className)} {...props} />
}
