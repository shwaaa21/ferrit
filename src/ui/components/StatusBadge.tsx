import { Badge } from "./ui/badge.tsx"
import { cn } from "../../lib/cn.ts"

type Status = "up" | "down" | "paused" | "pending"

const label: Record<Status, string> = {
  up: "Up",
  down: "Down",
  paused: "Paused",
  pending: "Pending",
}

const dot: Record<Status, string> = {
  up: "bg-[var(--status-up)]",
  down: "bg-[var(--status-down)]",
  paused: "bg-[var(--status-paused)]",
  pending: "bg-[var(--status-pending)]",
}

export function StatusBadge({ status, className }: { status: Status; className?: string }) {
  return (
    <Badge variant={status} className={cn("gap-1.5 pl-1.5", className)}>
      <span className={cn("h-2 w-2 rounded-full", dot[status])} aria-hidden />
      {label[status]}
    </Badge>
  )
}
