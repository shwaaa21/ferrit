import { QueryClient } from "@tanstack/react-query"

/** Shared QueryClient factory per ADR-005 (30s stale, single retry). */
export const createQueryClient = (): QueryClient =>
  new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        retry: 1,
        refetchOnWindowFocus: false,
      },
    },
  })
