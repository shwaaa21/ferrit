import { describe, expect, it } from "vitest"
import { createQueryClient } from "./queryClient.ts"

describe("createQueryClient", () => {
  it("uses the ADR-005 defaults (30s stale, single retry)", () => {
    const client = createQueryClient()
    expect(client.getDefaultOptions().queries?.staleTime).toBe(30_000)
    expect(client.getDefaultOptions().queries?.retry).toBe(1)
  })

  it("creates independent caches per client", () => {
    const a = createQueryClient()
    const b = createQueryClient()
    a.setQueryData(["teams"], [{ id: "t1", name: "Alpha" }])
    expect(b.getQueryData(["teams"])).toBeUndefined()
  })
})
