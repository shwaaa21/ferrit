import { describe, expect, it } from "vitest"
import { clientAddress } from "./clientAddress.ts"

describe("clientAddress", () => {
  it("uses the socket's address when no proxy is trusted, ignoring X-Forwarded-For", () => {
    expect(clientAddress({ remoteAddress: "203.0.113.7", forwardedFor: "198.51.100.1" }, 0)).toBe("203.0.113.7")
  })

  it("reads the client from X-Forwarded-For past the trusted proxies, so a visitor can't forge it", () => {
    // The visitor sent "1.1.1.1"; our one proxy appended the address it saw.
    expect(clientAddress({ remoteAddress: "10.0.0.2", forwardedFor: "1.1.1.1, 198.51.100.9" }, 1)).toBe("198.51.100.9")
    // Two proxies (a CDN, then a load balancer): the CDN's entry is the client.
    expect(clientAddress({ remoteAddress: "10.0.0.2", forwardedFor: "1.1.1.1, 198.51.100.9, 172.16.0.4" }, 2)).toBe("198.51.100.9")
  })

  it("falls back to the socket when X-Forwarded-For is missing or shorter than the proxy chain", () => {
    expect(clientAddress({ remoteAddress: "10.0.0.2" }, 1)).toBe("10.0.0.2")
    expect(clientAddress({ remoteAddress: "10.0.0.2", forwardedFor: "198.51.100.9" }, 2)).toBe("10.0.0.2")
  })

  it("groups IPv6 clients by their /64, since one household or host gets a whole /64", () => {
    expect(clientAddress({ remoteAddress: "2001:db8:abcd:12:1:2:3:4" }, 0)).toBe("2001:db8:abcd:12::/64")
    expect(clientAddress({ remoteAddress: "2001:db8:abcd:12::99" }, 0)).toBe("2001:db8:abcd:12::/64")
  })

  it("reads an IPv4 client behind an IPv6 socket as plain IPv4", () => {
    expect(clientAddress({ remoteAddress: "::ffff:203.0.113.7" }, 0)).toBe("203.0.113.7")
  })

  it("is 'unknown' when there's no address at all, so those requests share one limit", () => {
    expect(clientAddress({}, 0)).toBe("unknown")
  })
})
