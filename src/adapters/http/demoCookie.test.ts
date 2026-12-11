import { describe, expect, it } from "vitest"
import { DEMO_COOKIE, demoCookieHeader, readDemoVisitor } from "./demoCookie.ts"

const visitor = "3f1c2a4e-9b7d-4e2a-8c1f-0a2b3c4d5e6f"

describe("readDemoVisitor", () => {
  it("reads the visitor id from the ferrit_demo cookie among others", () => {
    expect(readDemoVisitor(`session=abc; ${DEMO_COOKIE}=${visitor}; theme=dark`)).toBe(visitor)
  })

  it("is undefined when there is no cookie header or no demo cookie", () => {
    expect(readDemoVisitor(undefined)).toBeUndefined()
    expect(readDemoVisitor("")).toBeUndefined()
    expect(readDemoVisitor("session=abc")).toBeUndefined()
  })

  it("treats a blank value as missing, so a fresh cookie is issued", () => {
    expect(readDemoVisitor(`${DEMO_COOKIE}=`)).toBeUndefined()
    expect(readDemoVisitor(`${DEMO_COOKIE}=   `)).toBeUndefined()
  })

  it("treats a malformed value as missing instead of throwing", () => {
    expect(() => readDemoVisitor(`${DEMO_COOKIE}=%E0`)).not.toThrow()
    expect(readDemoVisitor(`${DEMO_COOKIE}=%E0`)).toBeUndefined()
  })

  it("treats a value that isn't a visitor id we would issue as missing", () => {
    expect(readDemoVisitor(`${DEMO_COOKIE}=${"x".repeat(500)}`)).toBeUndefined()
    expect(readDemoVisitor(`${DEMO_COOKIE}=<script>`)).toBeUndefined()
  })
})

describe("demoCookieHeader", () => {
  it("round-trips through readDemoVisitor", () => {
    const header = demoCookieHeader(visitor)
    expect(header).toContain("HttpOnly")
    expect(header).toContain("SameSite=Lax")
    expect(readDemoVisitor(header.split(";")[0])).toBe(visitor)
  })

  it("is Secure when the site is served over HTTPS", () => {
    expect(demoCookieHeader(visitor, { secure: true })).toContain("; Secure")
    expect(demoCookieHeader(visitor)).not.toContain("Secure")
  })
})
