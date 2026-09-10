import { describe, expect, it } from "vitest"
import { DateTime } from "effect"
import { CheckError } from "./errors.ts"
import { CheckResult, isSuccessStatus } from "./CheckResult.ts"

describe("isSuccessStatus", () => {
  it("treats 2xx as success by default", () => {
    expect(isSuccessStatus(200)).toBe(true)
    expect(isSuccessStatus(204)).toBe(true)
    expect(isSuccessStatus(299)).toBe(true)
  })

  it("treats non-2xx as failure by default", () => {
    expect(isSuccessStatus(301)).toBe(false)
    expect(isSuccessStatus(500)).toBe(false)
    expect(isSuccessStatus(199)).toBe(false)
  })

  it("supports exact expected status codes", () => {
    expect(isSuccessStatus(404, "404")).toBe(true)
    expect(isSuccessStatus(200, "404")).toBe(false)
  })

  it("supports status class expectations like 3xx", () => {
    expect(isSuccessStatus(301, "3xx")).toBe(true)
    expect(isSuccessStatus(200, "3xx")).toBe(false)
  })
})

describe("CheckResult", () => {
  it("constructs a successful result", () => {
    const checkedAt = DateTime.makeUnsafe(new Date("2026-02-01T00:00:00Z"))
    const result = new CheckResult({
      id: "chk-1",
      monitorId: "mon-1",
      checkedAt,
      success: true,
      statusCode: 200,
      latencyMs: 123,
    })
    expect(result.success).toBe(true)
    expect(result.errorTag).toBe(undefined)
  })

  it("constructs a failure result with error tag", () => {
    const checkedAt = DateTime.makeUnsafe(new Date("2026-02-01T00:00:00Z"))
    const result = new CheckResult({
      id: "chk-2",
      monitorId: "mon-1",
      checkedAt,
      success: false,
      latencyMs: 3000,
      errorTag: "Timeout",
      errorMessage: "timed out after 3000ms",
    })
    expect(result.success).toBe(false)
    expect(result.errorTag).toBe("Timeout")
  })
})

describe("CheckError", () => {
  it("carries a kind tag", () => {
    const err = new CheckError({ kind: "NetworkError", message: "boom" })
    expect(err._tag).toBe("CheckError")
    expect(err.kind).toBe("NetworkError")
  })
})
