import { isIP } from "node:net"

// Who a request comes from, for per-client rate limits. Behind proxies the
// socket's address is the nearest proxy, so the client is read from
// X-Forwarded-For — but only as many entries back as there are proxies we
// run (`trustedProxyHops`): every entry before those is whatever the client
// chose to send, so trusting it would let anyone pick their own address.

export interface RequestAddresses {
  /** The socket's peer address. */
  readonly remoteAddress?: string | undefined
  /** The X-Forwarded-For header, if any. */
  readonly forwardedFor?: string | undefined
}

/** Expands an IPv6 address to its eight 16-bit groups, or undefined if it isn't one. */
const ipv6Groups = (address: string): ReadonlyArray<string> | undefined => {
  if (isIP(address) !== 6) return undefined
  const [head = "", tail] = address.split("::")
  const left = head === "" ? [] : head.split(":")
  const right = tail === undefined || tail === "" ? [] : tail.split(":")
  const missing = 8 - left.length - right.length
  if (tail === undefined && missing !== 0) return undefined
  return [...left, ...Array.from({ length: Math.max(0, missing) }, () => "0"), ...right]
}

/** One key per client: IPv4 as is, IPv4-mapped IPv6 as IPv4, other IPv6 by its /64. */
const normalise = (address: string): string | undefined => {
  const trimmed = address.trim()
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(trimmed)
  if (mapped?.[1] !== undefined && isIP(mapped[1]) === 4) return mapped[1]
  if (isIP(trimmed) === 4) return trimmed
  const groups = ipv6Groups(trimmed)
  if (groups === undefined) return undefined
  const prefix = groups.slice(0, 4).map((group) => group.toLowerCase().replace(/^0+(?=.)/, ""))
  return `${prefix.join(":")}::/64`
}

/**
 * The client's address as a rate-limit key. `trustedProxyHops` is how many
 * proxies of ours sit in front of this server (0: clients connect directly).
 */
export const clientAddress = (request: RequestAddresses, trustedProxyHops: number): string => {
  const socket = request.remoteAddress === undefined ? undefined : normalise(request.remoteAddress)
  if (trustedProxyHops > 0 && request.forwardedFor !== undefined) {
    const hops = request.forwardedFor.split(",").map((entry) => entry.trim()).filter((entry) => entry !== "")
    // Our nearest proxy is the socket; each proxy before it appended one entry.
    const fromProxies = hops.length - (trustedProxyHops - 1)
    const entry = fromProxies >= 1 ? hops[fromProxies - 1] : undefined
    const client = entry === undefined ? undefined : normalise(entry)
    if (client !== undefined) return client
  }
  return socket ?? "unknown"
}
