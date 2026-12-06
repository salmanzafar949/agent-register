// The address rule, signing, and sending one request.
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import { WebhookAddressError, blockedAddress, checkWebhookUrl, createSender, signBody, verifySignature } from '../src/team/webhook-send'

const BLOCKED = [
  '127.0.0.1', '127.1.2.3', '10.0.0.1', '10.255.255.255', '172.16.0.1', '172.31.255.255', '192.168.0.1', '192.168.255.255',
  '169.254.169.254', '169.254.0.1', '0.0.0.0', '0.1.2.3', '100.64.0.1', '100.127.255.255', '192.0.0.1', '198.18.0.1', '224.0.0.1', '255.255.255.255',
  '::', '::1', 'fe80::1', 'febf::1', 'fc00::1', 'fd12:3456::1', 'ff02::1', 'fec0::1',
  // IPv4 inside IPv6
  '::ffff:127.0.0.1', '::ffff:7f00:1', '::ffff:10.1.2.3', '::ffff:169.254.169.254', '::ffff:a9fe:a9fe', '0:0:0:0:0:ffff:192.168.1.1',
  '::127.0.0.1', '::a00:1', '64:ff9b::7f00:1', '64:ff9b::169.254.169.254', '2002:7f00:1::', '2002:a9fe:a9fe::1', '2001:0:4136:e378:8000:63bf:3fff:fdd2',
  'fe80::1%eth0',
]
const ALLOWED = ['93.184.216.34', '8.8.8.8', '1.1.1.1', '172.15.0.1', '172.32.0.1', '100.63.255.255', '100.128.0.1', '192.169.0.1', '2606:4700:4700::1111', '2001:4860:4860::8888', '::ffff:8.8.8.8', '::ffff:808:808', '64:ff9b::808:808', '2002:808:808::1']

describe('the address rule', () => {
  it.each(BLOCKED)('refuses %s', (ip) => {
    expect(blockedAddress(ip)).toBeTruthy()
  })

  it.each(ALLOWED)('allows %s', (ip) => {
    expect(blockedAddress(ip)).toBeUndefined()
  })

  it('refuses literal addresses in a URL, whatever form the host is written in, unless private addresses are allowed', () => {
    for (const u of [
      'http://127.0.0.1/hook', 'http://localhost:8080/x'.replace('localhost', '127.0.0.1'), 'http://[::1]:3000/', 'http://[::ffff:127.0.0.1]/', 'http://[::ffff:7f00:1]/',
      'http://[fe80::1]/', 'http://[fd00::1]/', 'http://169.254.169.254/latest/meta-data/', 'http://[::ffff:a9fe:a9fe]/', 'http://10.0.0.5/', 'https://192.168.1.10:8443/h',
      'http://2130706433/', 'http://0x7f.1/', 'http://017700000001/', 'http://127.1/', 'http://0/',
    ]) {
      expect(() => checkWebhookUrl(u), u).toThrow(WebhookAddressError)
      expect(() => checkWebhookUrl(u, { allowPrivate: true }), u).not.toThrow()
    }
  })

  it('takes only http and https, with no login in the address', () => {
    for (const u of ['ftp://example.com/', 'file:///etc/passwd', 'gopher://x/', 'javascript:alert(1)', 'example.com/hook', '']) {
      expect(() => checkWebhookUrl(u, { allowPrivate: true }), u).toThrow(WebhookAddressError)
    }
    expect(() => checkWebhookUrl('https://user:pw@example.com/')).toThrow(/user name or password/)
    expect(checkWebhookUrl('https://example.com/hook?x=1').href).toBe('https://example.com/hook?x=1')
  })
})

describe('signing', () => {
  it('signs "<timestamp>.<body>" with HMAC-SHA256, and verifies it', () => {
    const sig = signBody('whsec_abc', 1_700_000_000, '{"a":1}')
    expect(sig).toMatch(/^sha256=[0-9a-f]{64}$/)
    expect(verifySignature({ secret: 'whsec_abc', timestamp: '1700000000', signature: sig, body: '{"a":1}', nowSeconds: 1_700_000_010 })).toBe(true)
  })

  it('rejects a tampered body, another secret, a malformed signature and an old or future timestamp', () => {
    const sig = signBody('s', 1_700_000_000, 'body')
    const ok = { secret: 's', timestamp: '1700000000', signature: sig, body: 'body', nowSeconds: 1_700_000_000 }
    expect(verifySignature(ok)).toBe(true)
    expect(verifySignature({ ...ok, body: 'bodY' })).toBe(false)
    expect(verifySignature({ ...ok, secret: 'other' })).toBe(false)
    expect(verifySignature({ ...ok, signature: 'sha256=00' })).toBe(false)
    expect(verifySignature({ ...ok, signature: '' })).toBe(false)
    expect(verifySignature({ ...ok, timestamp: '1700000001' })).toBe(false) // signed for another time
    expect(verifySignature({ ...ok, nowSeconds: 1_700_000_301 })).toBe(false)
    expect(verifySignature({ ...ok, nowSeconds: 1_699_999_000 })).toBe(false)
    expect(verifySignature({ ...ok, timestamp: 'x' })).toBe(false)
  })
})

interface Seen { method: string; url: string; headers: http.IncomingHttpHeaders; body: string }
const servers: http.Server[] = []
afterEach(async () => {
  for (const s of servers.splice(0)) await new Promise<void>((r) => { s.close(() => r()); s.closeAllConnections() })
})

async function receiver(handle: (req: http.IncomingMessage, res: http.ServerResponse, body: string) => void) {
  const seen: Seen[] = []
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (c) => chunks.push(c))
    req.on('end', () => {
      const body = Buffer.concat(chunks).toString()
      seen.push({ method: req.method!, url: req.url!, headers: req.headers, body })
      handle(req, res, body)
    })
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()))
  servers.push(server)
  return { seen, port: (server.address() as AddressInfo).port }
}

const base = { secret: 'whsec_test', event: 'changed', deliveryId: 'dl_1', body: '{"id":7}', timestamp: 1_700_000_000 }

describe('sending a request', () => {
  it('posts the body with the headers, signed so the receiver can check it', async () => {
    const r = await receiver((_q, res) => res.end('ok'))
    const out = await createSender({ allowPrivate: true }).send({ ...base, url: `http://127.0.0.1:${r.port}/hook?x=1` })
    expect(out).toEqual({ ok: true, status: 200 })
    const got = r.seen[0]!
    expect(got.method).toBe('POST')
    expect(got.url).toBe('/hook?x=1')
    expect(got.body).toBe('{"id":7}')
    expect(got.headers).toMatchObject({
      'content-type': 'application/json', 'user-agent': 'agent-register', 'x-register-event': 'changed', 'x-register-delivery': 'dl_1', 'x-register-timestamp': '1700000000',
    })
    expect(got.headers['x-register-signature']).toBe(signBody('whsec_test', 1_700_000_000, '{"id":7}'))
    expect(verifySignature({ secret: 'whsec_test', timestamp: got.headers['x-register-timestamp'] as string, signature: got.headers['x-register-signature'] as string, body: got.body, nowSeconds: 1_700_000_001 })).toBe(true)
    // a body changed on the way does not verify
    expect(verifySignature({ secret: 'whsec_test', timestamp: '1700000000', signature: got.headers['x-register-signature'] as string, body: got.body.replace('7', '8'), nowSeconds: 1_700_000_001 })).toBe(false)
  })

  it('counts only a 2xx as delivered, and reports the status otherwise', async () => {
    for (const [code, ok] of [[200, true], [201, true], [204, true], [301, false], [400, false], [404, false], [500, false], [503, false]] as const) {
      const r = await receiver((_q, res) => { res.statusCode = code; res.end() })
      const out = await createSender({ allowPrivate: true }).send({ ...base, url: `http://127.0.0.1:${r.port}/` })
      expect(out.ok, String(code)).toBe(ok)
      expect(out.status).toBe(code)
    }
  })

  it('does not follow a redirect', async () => {
    const target = await receiver((_q, res) => res.end('should not be reached'))
    const r = await receiver((_q, res) => { res.statusCode = 302; res.setHeader('Location', `http://127.0.0.1:${target.port}/elsewhere`); res.end() })
    const out = await createSender({ allowPrivate: true }).send({ ...base, url: `http://127.0.0.1:${r.port}/` })
    expect(out).toMatchObject({ ok: false, status: 302 })
    await new Promise((res) => setTimeout(res, 200))
    expect(target.seen).toEqual([])
  })

  it('gives up on a receiver that does not answer within the time limit', async () => {
    const r = await receiver(() => undefined)
    const started = Date.now()
    const out = await createSender({ allowPrivate: true, timeoutMs: 300 }).send({ ...base, url: `http://127.0.0.1:${r.port}/` })
    expect(out.ok).toBe(false)
    expect(out.status).toBeUndefined()
    expect(out.error).toContain('no answer')
    expect(Date.now() - started).toBeLessThan(1500)
  })

  it('reports a network error without hanging', async () => {
    const r = await receiver((_q, res) => res.end())
    const port = r.port
    await new Promise<void>((res) => { servers[0]!.close(() => res()) })
    const out = await createSender({ allowPrivate: true }).send({ ...base, url: `http://127.0.0.1:${port}/` })
    expect(out.ok).toBe(false)
    expect(out.error).toMatch(/ECONNREFUSED/)
  })

  it('reads only a few kB of a huge answer and still reports the status', async () => {
    const r = await receiver((_q, res) => { res.statusCode = 200; res.write('x'.repeat(100_000)); setTimeout(() => res.end('x'.repeat(10_000_000)), 50) })
    const out = await createSender({ allowPrivate: true }).send({ ...base, url: `http://127.0.0.1:${r.port}/` })
    expect(out).toEqual({ ok: true, status: 200 })
  })

  it('refuses a private address without calling it, and a host name that resolves to one, however many addresses it has', async () => {
    const r = await receiver((_q, res) => res.end())
    const strict = createSender()
    const direct = await strict.send({ ...base, url: `http://127.0.0.1:${r.port}/` })
    expect(direct.ok).toBe(false)
    expect(direct.error).toContain('AGENT_REGISTER_WEBHOOK_ALLOW_PRIVATE')
    const named = createSender({ resolve: async () => [{ address: '127.0.0.1', family: 4 }] })
    expect((await named.send({ ...base, url: `http://hooks.example.test:${r.port}/` })).error).toContain('127.0.0.1')
    // one bad address among good ones is enough
    const mixed = createSender({ resolve: async () => [{ address: '93.184.216.34', family: 4 }, { address: '10.0.0.7', family: 4 }] })
    expect((await mixed.send({ ...base, url: `http://hooks.example.test:${r.port}/` })).ok).toBe(false)
    const v6 = createSender({ resolve: async () => [{ address: '::ffff:127.0.0.1', family: 6 }] })
    expect((await v6.send({ ...base, url: `http://hooks.example.test:${r.port}/` })).ok).toBe(false)
    const meta = createSender({ resolve: async () => [{ address: '169.254.169.254', family: 4 }] })
    expect((await meta.send({ ...base, url: 'http://metadata.example.test/latest/' })).ok).toBe(false)
    expect((await createSender().send({ ...base, url: `http://localhost:${r.port}/` })).ok).toBe(false) // the real resolver
    expect(r.seen).toEqual([])
  })

  it('looks the name up once and connects to the address it checked', async () => {
    const r = await receiver((_q, res) => res.end())
    let lookups = 0
    const sender = createSender({ allowPrivate: true, resolve: async () => { lookups++; return [{ address: '127.0.0.1', family: 4 }] } })
    expect(await sender.send({ ...base, url: `http://hooks.example.test:${r.port}/` })).toEqual({ ok: true, status: 200 })
    expect(lookups).toBe(1)
    expect(r.seen[0]!.headers.host).toBe(`hooks.example.test:${r.port}`)
  })

  it('does not put the secret or the body in an error', async () => {
    const r = await receiver((_q, res) => { res.statusCode = 500; res.end('boom whsec_test {"id":7}') })
    const out = await createSender({ allowPrivate: true }).send({ ...base, url: `http://127.0.0.1:${r.port}/` })
    expect(JSON.stringify(out)).not.toContain('whsec_test')
    expect(JSON.stringify(out)).not.toContain('"id":7')
    expect(JSON.stringify(out)).not.toContain('boom')
  })
})
