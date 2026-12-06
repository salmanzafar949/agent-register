// Sending one signed webhook request, and the rule about which addresses the server may call.
//
// The server calls nothing but configured webhook addresses. By default it refuses an address that is, or resolves to,
// loopback, link-local (including the cloud metadata address 169.254.169.254), private or unique-local space, so that
// a webhook cannot be used to reach into the network the server runs in. `allowPrivate` lifts the rule for teams whose
// receivers live on their own network. The name is resolved once, every address returned is checked, and the connection
// is made to an address that was checked: the socket's own lookup is the checked one, so a second lookup cannot change
// the answer. Redirects are never followed; the response body is read up to a few kB and thrown away.
import { createHmac, timingSafeEqual } from 'node:crypto'
import dns from 'node:dns'
import http from 'node:http'
import https from 'node:https'
import net from 'node:net'

export const SIGNATURE_TOLERANCE_SECONDS = 300
export const REQUEST_TIMEOUT_MS = 10_000
const BODY_CAP = 4096

// Address rule -------------------------------------------------------------------------------------------------

/** Why an IPv4 address (four bytes) is off limits, or undefined when it may be called. */
function blockedV4(b: number[]): string | undefined {
  const [a, c] = [b[0]!, b[1]!]
  if (a === 0) return 'the "this network" range'
  if (a === 10) return 'a private address'
  if (a === 100 && c >= 64 && c <= 127) return 'a shared (carrier-grade NAT) address'
  if (a === 127) return 'a loopback address'
  if (a === 169 && c === 254) return 'a link-local address (the cloud metadata address is here)'
  if (a === 172 && c >= 16 && c <= 31) return 'a private address'
  if (a === 192 && c === 0 && b[2] === 0) return 'a reserved address'
  if (a === 192 && c === 168) return 'a private address'
  if (a === 198 && (c === 18 || c === 19)) return 'a benchmarking address'
  if (a >= 224) return 'a multicast or reserved address'
  return undefined
}

function v4Of(groups: number[], at: number): number[] {
  return [groups[at]! >> 8, groups[at]! & 255, groups[at + 1]! >> 8, groups[at + 1]! & 255]
}

/** The eight 16-bit groups of an IPv6 address, or undefined when it is not one. */
function groupsOfV6(ip: string): number[] | undefined {
  let text = ip.split('%')[0]!
  const dotted = /(\d{1,3}(?:\.\d{1,3}){3})$/.exec(text)
  if (dotted) {
    const p = dotted[1]!.split('.').map(Number)
    if (p.some((n) => n > 255)) return undefined
    text = `${text.slice(0, -dotted[1]!.length)}${((p[0]! << 8) | p[1]!).toString(16)}:${((p[2]! << 8) | p[3]!).toString(16)}`
  }
  const halves = text.split('::')
  if (halves.length > 2) return undefined
  const parse = (s: string) => (s === '' ? [] : s.split(':'))
  const head = parse(halves[0]!)
  const tail = halves.length === 2 ? parse(halves[1]!) : []
  if (halves.length === 1 && head.length !== 8) return undefined
  if (halves.length === 2 && head.length + tail.length > 7) return undefined
  const fill = halves.length === 2 ? new Array<string>(8 - head.length - tail.length).fill('0') : []
  const all = [...head, ...fill, ...tail]
  if (all.length !== 8 || !all.every((g) => /^[0-9a-f]{1,4}$/i.test(g))) return undefined
  return all.map((g) => parseInt(g, 16))
}

/**
 * Why a literal IP address may not be called, or undefined when it may. IPv6 forms that carry an IPv4 address
 * (IPv4-mapped `::ffff:a.b.c.d`, the older IPv4-compatible form, NAT64 `64:ff9b::/96` and 6to4 `2002::/16`) are judged by the
 * IPv4 address they carry.
 */
export function blockedAddress(ip: string): string | undefined {
  const bare = ip.startsWith('[') && ip.endsWith(']') ? ip.slice(1, -1) : ip
  const kind = net.isIP(bare)
  if (kind === 4) return blockedV4(bare.split('.').map(Number))
  if (kind !== 6) return 'not an IP address'
  const g = groupsOfV6(bare)
  if (!g) return 'not an IP address'
  if (g.every((x) => x === 0)) return 'the unspecified address'
  if (g.slice(0, 7).every((x) => x === 0) && g[7] === 1) return 'a loopback address'
  const mapped = g.slice(0, 5).every((x) => x === 0) && g[5] === 0xffff
  const compatible = g.slice(0, 6).every((x) => x === 0)
  const nat64 = g[0] === 0x64 && g[1] === 0xff9b && g.slice(2, 6).every((x) => x === 0)
  if (mapped || compatible || nat64) {
    const why = blockedV4(v4Of(g, 6))
    return why ? `${why}, written as an IPv6 address` : undefined
  }
  if (g[0] === 0x64 && g[1] === 0xff9b && g[2] === 1) return 'a NAT64 local-use address'
  if (g[0] === 0x2002) {
    const why = blockedV4(v4Of(g, 1))
    return why ? `${why}, inside a 6to4 address` : undefined
  }
  if (g[0] === 0x2001 && g[1] === 0) return 'a Teredo tunnel address'
  if ((g[0]! & 0xfe00) === 0xfc00) return 'a unique-local address'
  if ((g[0]! & 0xffc0) === 0xfe80) return 'a link-local address'
  if ((g[0]! & 0xffc0) === 0xfec0) return 'a site-local address'
  if ((g[0]! & 0xff00) === 0xff00) return 'a multicast address'
  if (g[0] === 0x100 && g[1] === 0 && g[2] === 0 && g[3] === 0) return 'a discard-only address'
  return undefined
}

export class WebhookAddressError extends Error {}

/** The URL of a webhook, checked as far as can be without the network. Throws WebhookAddressError with a message to show. */
export function checkWebhookUrl(text: string, opts: { allowPrivate?: boolean } = {}): URL {
  let url: URL
  try {
    url = new URL(text)
  } catch {
    throw new WebhookAddressError(`"${text}" is not an address. Use the form https://example.com/hook`)
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new WebhookAddressError('A webhook address starts with http:// or https://')
  if (url.username || url.password) throw new WebhookAddressError('A webhook address cannot hold a user name or password; the signature is how the receiver trusts the request.')
  if (!url.hostname) throw new WebhookAddressError('A webhook address needs a host name.')
  const host = url.hostname.replace(/^\[|\]$/g, '')
  if (!opts.allowPrivate && net.isIP(host)) {
    const why = blockedAddress(host)
    if (why) throw new WebhookAddressError(refusal(host, why))
  }
  return url
}

const refusal = (host: string, why: string): string =>
  `${host} is ${why}. The server does not call such addresses unless AGENT_REGISTER_WEBHOOK_ALLOW_PRIVATE=1 is set.`

// Signing --------------------------------------------------------------------------------------------------------

/** `sha256=<hex HMAC-SHA256 of "<timestamp>.<raw body>" keyed with the secret>`. */
export function signBody(secret: string, timestamp: number | string, body: string): string {
  return `sha256=${createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex')}`
}

/** What a receiver does: the signature must match and the timestamp must be recent. */
export function verifySignature(opts: { secret: string; timestamp: string; signature: string; body: string; nowSeconds?: number; toleranceSeconds?: number }): boolean {
  const age = Math.abs((opts.nowSeconds ?? Date.now() / 1000) - Number(opts.timestamp))
  if (!Number.isFinite(age) || age > (opts.toleranceSeconds ?? SIGNATURE_TOLERANCE_SECONDS)) return false
  const want = Buffer.from(signBody(opts.secret, opts.timestamp, opts.body))
  const got = Buffer.from(opts.signature)
  return want.length === got.length && timingSafeEqual(want, got)
}

// Sending --------------------------------------------------------------------------------------------------------

export interface SendRequest {
  url: string
  secret: string
  /** The event type, for `X-Register-Event`. */
  event: string
  deliveryId: string
  /** The JSON text to post, exactly as signed. */
  body: string
  /** Unix seconds. */
  timestamp: number
}

export interface SendResult {
  ok: boolean
  /** The HTTP status, when the receiver answered. */
  status?: number
  /** A short reason when it did not succeed. Never holds the secret or the body. */
  error?: string
}

export interface Sender {
  send(req: SendRequest): Promise<SendResult>
}

export interface SenderOptions {
  allowPrivate?: boolean
  timeoutMs?: number
  /** Resolve a host name to every address it has. Default: the system resolver. Tests give their own. */
  resolve?: (host: string) => Promise<{ address: string; family: number }[]>
}

const systemResolve = async (host: string) => (await dns.promises.lookup(host, { all: true, verbatim: true })).map((a) => ({ address: a.address, family: a.family }))

const short = (e: unknown): string => {
  const err = e as { code?: string; message?: string }
  const text = err?.code && err.message && !err.message.startsWith(err.code) ? `${err.code}: ${err.message}` : (err?.message ?? String(e))
  return text.replace(/\s+/g, ' ').slice(0, 200)
}

export function createSender(opts: SenderOptions = {}): Sender {
  const resolve = opts.resolve ?? systemResolve
  const timeoutMs = opts.timeoutMs ?? REQUEST_TIMEOUT_MS

  // The socket's own lookup: resolve, check every address, hand back only addresses that passed.
  const checkedLookup = (hostname: string, options: dns.LookupOptions, cb: (...a: any[]) => void): void => {
    resolve(hostname).then((found) => {
      if (found.length === 0) return cb(new Error(`${hostname} has no address`))
      if (!opts.allowPrivate) {
        for (const a of found) {
          const why = blockedAddress(a.address)
          if (why) return cb(new WebhookAddressError(refusal(`${hostname} (${a.address})`, why)))
        }
      }
      if (options.all) return cb(null, found)
      cb(null, found[0]!.address, found[0]!.family)
    }, (e) => cb(e))
  }

  return {
    send(req) {
      return new Promise<SendResult>((resolveResult) => {
        let url: URL
        try {
          url = checkWebhookUrl(req.url, opts.allowPrivate ? { allowPrivate: true } : {})
        } catch (e) {
          return resolveResult({ ok: false, error: (e as Error).message.slice(0, 200) })
        }
        const secure = url.protocol === 'https:'
        let settled = false
        let timer: NodeJS.Timeout | undefined
        const finish = (r: SendResult) => {
          if (settled) return
          settled = true
          if (timer) clearTimeout(timer)
          resolveResult(r)
        }
        const payload = Buffer.from(req.body)
        const clientReq = (secure ? https : http).request({
          protocol: url.protocol,
          hostname: url.hostname.replace(/^\[|\]$/g, ''),
          port: url.port || undefined,
          path: `${url.pathname}${url.search}`,
          method: 'POST',
          agent: false,
          lookup: checkedLookup as never,
          headers: {
            'Content-Type': 'application/json',
            'Content-Length': payload.length,
            'User-Agent': 'agent-register',
            'X-Register-Event': req.event,
            'X-Register-Delivery': req.deliveryId,
            'X-Register-Timestamp': String(req.timestamp),
            'X-Register-Signature': signBody(req.secret, req.timestamp, req.body),
          },
        }, (res) => {
          const status = res.statusCode ?? 0
          let read = 0
          res.on('data', (chunk: Buffer) => {
            read += chunk.length
            if (read > BODY_CAP) res.destroy()
          })
          res.on('error', () => undefined)
          // The answer is known; a receiver that goes on talking is cut off.
          const drain = setTimeout(() => clientReq.destroy(), 2000)
          drain.unref()
          res.on('close', () => { clearTimeout(drain); clientReq.destroy() })
          // A redirect is an answer like any other: it is not followed, and it is not a success.
          finish(status >= 200 && status < 300 ? { ok: true, status } : { ok: false, status, error: `the receiver answered ${status}` })
        })
        timer = setTimeout(() => {
          finish({ ok: false, error: `no answer within ${timeoutMs / 1000} seconds` })
          clientReq.destroy()
        }, timeoutMs)
        timer.unref()
        clientReq.on('error', (e) => finish({ ok: false, error: short(e) }))
        clientReq.end(payload)
      })
    },
  }
}
