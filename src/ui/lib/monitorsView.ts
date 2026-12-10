export type MonitorStatus = "up" | "down" | "paused" | "pending"

export interface MonitorViewItem {
  readonly id: string
  /** Absent means an HTTP monitor. */
  readonly kind?: "http" | "auto_test"
  readonly name: string
  readonly url: string
  readonly status: MonitorStatus
}

export interface MonitorQuery {
  readonly status: MonitorStatus | "all"
  readonly query: string
  readonly sortBy: "name"
  readonly page: number
  readonly pageSize: number
}

export interface MonitorQueryResult {
  readonly items: ReadonlyArray<MonitorViewItem>
  readonly total: number
  readonly totalPages: number
  readonly page: number
  readonly pageSize: number
}

export const paginateMonitors = (
  monitors: ReadonlyArray<MonitorViewItem>,
  page: number,
  pageSize: number,
): MonitorQueryResult => {
  const safePage = Math.max(1, Math.floor(page))
  const safeSize = Math.max(1, Math.floor(pageSize))
  const total = monitors.length
  const totalPages = Math.max(1, Math.ceil(total / safeSize))
  const start = (safePage - 1) * safeSize
  return {
    items: monitors.slice(start, start + safeSize),
    total,
    totalPages,
    page: safePage,
    pageSize: safeSize,
  }
}

export const queryMonitors = (
  monitors: ReadonlyArray<MonitorViewItem>,
  query: MonitorQuery,
): MonitorQueryResult => {
  const needle = query.query.trim().toLowerCase()
  const filtered = monitors.filter((m) => {
    if (query.status !== "all" && m.status !== query.status) {
      return false
    }
    if (needle.length === 0) {
      return true
    }
    return m.name.toLowerCase().includes(needle) || m.url.toLowerCase().includes(needle)
  })
  const sorted = [...filtered].sort((a, b) => a.name.localeCompare(b.name))
  return paginateMonitors(sorted, query.page, query.pageSize)
}
