import { describe, expect, it } from "vitest"
import { isPrivateHost } from "./SsrfGuard.ts"

describe("isPrivateHost", () => {
  it("flags loopback, private, link-local, carrier-grade NAT and metadata addresses", () => {
    for (const host of ["localhost", "app.localhost", "127.0.0.1", "10.1.2.3", "172.16.0.1", "172.31.255.255", "192.168.1.10",
      "169.254.169.254", "100.64.0.1", "0.0.0.0", "metadata.google.internal", "[::1]", "::", "fd12:3456::1", "fe80::1", "::ffff:10.0.0.1"]) {
      expect(isPrivateHost(host), host).toBe(true)
    }
  })

  it("allows public names and addresses", () => {
    for (const host of ["example.com", "shop.example.co.uk", "8.8.8.8", "172.32.0.1", "192.169.0.1", "2606:4700::1111"]) {
      expect(isPrivateHost(host), host).toBe(false)
    }
  })
})
