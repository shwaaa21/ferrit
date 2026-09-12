import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import type { TeamOption } from "../components/TeamSwitcher.tsx"
import {
  ApiError,
  createMonitor,
  fetchChecks,
  fetchMonitors,
  fetchTeams,
  mergeCheckSamples,
  type CreateMonitorInput,
  type DashboardCheckSample,
  type DashboardMonitorView,
} from "./client.ts"

export type LoadState = "loading" | "error" | "success"

const messageOf = (error: unknown, fallback: string): string =>
  error instanceof ApiError ? error.message : fallback

const toLoadState = (status: "pending" | "error" | "success"): LoadState =>
  status === "pending" ? "loading" : status

export interface TeamsResult {
  readonly teams: ReadonlyArray<TeamOption>
  readonly state: LoadState
  readonly errorMessage?: string | undefined
  readonly retry: () => void
}

/** Cookie-session teams loader (ADR-005: TanStack Query). */
export const useTeams = (): TeamsResult => {
  const queryClient = useQueryClient()
  const query = useQuery({ queryKey: ["teams"], queryFn: () => fetchTeams() })
  return {
    teams: query.data ?? [],
    state: toLoadState(query.status),
    ...(query.error !== null ? { errorMessage: messageOf(query.error, "Failed to load teams") } : {}),
    retry: () => {
      void queryClient.invalidateQueries({ queryKey: ["teams"] })
    },
  }
}

export interface MonitorsResult {
  readonly monitors: ReadonlyArray<DashboardMonitorView>
  readonly state: LoadState
  readonly errorMessage?: string | undefined
  readonly retry: () => void
  readonly refresh: () => void
}

/** Team monitors loader. Re-fetches when teamId changes (ADR-005: TanStack Query). */
export const useMonitors = (teamId: string | undefined): MonitorsResult => {
  const queryClient = useQueryClient()
  const enabled = teamId !== undefined && teamId.length > 0
  const query = useQuery({
    queryKey: ["monitors", teamId ?? ""],
    queryFn: () => fetchMonitors(teamId as string),
    enabled,
  })
  const refresh = (): void => {
    void queryClient.invalidateQueries({ queryKey: ["monitors", teamId ?? ""] })
  }
  if (!enabled) {
    return { monitors: [], state: "success", retry: refresh, refresh }
  }
  return {
    monitors: query.data ?? [],
    state: toLoadState(query.status),
    ...(query.error !== null ? { errorMessage: messageOf(query.error, "Failed to load monitors") } : {}),
    retry: refresh,
    refresh,
  }
}

export interface TeamChecksResult {
  readonly samples: ReadonlyArray<DashboardCheckSample>
}

/** Recent samples across the team's monitors for aggregates/sparklines. Best-effort: failures yield []. */
export const useTeamChecks = (monitors: ReadonlyArray<DashboardMonitorView>): TeamChecksResult => {
  const ids = monitors.map((m) => m.id)
  const idsKey = ids.join(",")
  const query = useQuery({
    queryKey: ["checks", idsKey],
    queryFn: async () => mergeCheckSamples(await Promise.all(ids.map((id) => fetchChecks(id, 20)))),
  })
  if (ids.length === 0) {
    return { samples: [] }
  }
  return { samples: query.data ?? [] }
}

export interface CreateMonitorResult {
  readonly create: (input: CreateMonitorInput) => void
  readonly pending: boolean
  readonly errorMessage?: string | undefined
  readonly reset: () => void
}

/** Creates a monitor in the team and refreshes its list on success. */
export const useCreateMonitor = (teamId: string): CreateMonitorResult => {
  const queryClient = useQueryClient()
  const mutation = useMutation({
    mutationFn: (input: CreateMonitorInput) => createMonitor(teamId, input),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["monitors", teamId] })
      void queryClient.invalidateQueries({ queryKey: ["checks"] })
    },
  })
  return {
    create: (input) => mutation.mutate(input),
    pending: mutation.isPending,
    ...(mutation.error !== null ? { errorMessage: messageOf(mutation.error, "Failed to create monitor") } : {}),
    reset: () => mutation.reset(),
  }
}
