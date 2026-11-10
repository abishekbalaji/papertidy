/**
 * Private addresses for Web Page to PDF (security check, 2026-11): a page
 * the user typed that is on the internet may not reach this computer or the
 * local network (its scripts run, D-037). Address literals and the names
 * that mean "here" are recognised; a public name that resolves to a private
 * address (DNS rebinding) is not.
 */

/** IPv4 ranges that aren't the public internet: [first octets, prefix length]. */
const PRIVATE_V4: readonly (readonly [number, number, number, number, number])[] = [
  [0, 0, 0, 0, 8], // "this network" (0.0.0.0 reaches local services)
  [10, 0, 0, 0, 8],
  [100, 64, 0, 0, 10], // carrier-grade NAT
  [127, 0, 0, 0, 8],
  [169, 254, 0, 0, 16], // link-local
  [172, 16, 0, 0, 12],
  [192, 168, 0, 0, 16]
]

function v4(host: string): number | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host)
  if (!m) return null
  const parts = m.slice(1).map(Number)
  if (parts.some((p) => p > 255)) return null
  return parts.reduce((a, p) => a * 256 + p, 0)
}

function privateV4(n: number): boolean {
  return PRIVATE_V4.some(([a, b, c, d, bits]) => {
    const base = ((a * 256 + b) * 256 + c) * 256 + d
    const size = 2 ** (32 - bits)
    return n >= base && n < base + size
  })
}

/** The IPv4 address an IPv4-mapped IPv6 address carries (::ffff:7f00:1 or ::ffff:127.0.0.1). */
function mappedV4(v6: string): number | null {
  const m = /^::ffff:(.+)$/.exec(v6)
  if (!m?.[1]) return null
  const dotted = v4(m[1])
  if (dotted !== null) return dotted
  const hex = /^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(m[1])
  return hex?.[1] && hex[2] ? parseInt(hex[1], 16) * 65536 + parseInt(hex[2], 16) : null
}

/** A URL's host is this computer or the local network. */
export function isPrivateHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, '')
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local')) return true
  const n = v4(host)
  if (n !== null) return privateV4(n)
  if (host.startsWith('[') && host.endsWith(']')) {
    const v6 = host.slice(1, -1)
    if (v6 === '::1' || v6 === '::') return true
    const mapped = mappedV4(v6)
    if (mapped !== null) return privateV4(mapped)
    // Unique local fc00::/7, link-local fe80::/10.
    return /^f[cd][0-9a-f]{0,2}:/.test(v6) || /^fe[89ab][0-9a-f]?:/.test(v6)
  }
  return false
}

/**
 * Whether a page the user typed may make a request: one on the internet
 * may not reach private addresses; a page the user typed on a private
 * address (their own server) may.
 */
export function allowedFromPage(pageUrl: string, requestUrl: string): boolean {
  let page: URL
  let request: URL
  try {
    page = new URL(pageUrl)
    request = new URL(requestUrl)
  } catch {
    return false
  }
  if (isPrivateHost(page.hostname)) return true
  return !isPrivateHost(request.hostname)
}
