import { describe, expect, it } from "vitest"
import { Effect } from "effect"
import { assertSafeUrl } from "./SsrfGuard.ts"

const runGuard = (url: string) => Effect.runPromiseExit(assertSafeUrl(url))

describe("assertSafeUrl", () => {
  it("allows ordinary public https urls", async () => {
    const { Exit } = await import("effect")
    const exit = await runGuard("https://example.com/health")
    expect(Exit.isSuccess(exit)).toBe(true)
  })

  it.each([
    "http://localhost/ping",
    "http://localhost:3000/ping",
    "http://127.0.0.1/ping",
    "http://[::1]/ping",
    "http://169.254.169.254/latest/meta-data",
    "http://metadata.google.internal/computeMetadata/v1/",
  ])("blocks SSRF target %s", async (url) => {
    const { Exit } = await import("effect")
    const exit = await runGuard(url)
    expect(Exit.isFailure(exit)).toBe(true)
    if (Exit.isFailure(exit)) {
      expect(String(exit.cause)).toContain("ValidationError")
    }
  })

  it("rejects non-http(s) urls", async () => {
    const { Exit } = await import("effect")
    const exit = await runGuard("ftp://example.com/file")
    expect(Exit.isFailure(exit)).toBe(true)
  })
})
