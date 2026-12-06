import { describe, expect, it } from 'vitest'
import { ConfigError, loadServerConfig } from '../src/team/config'
import { RateLimiter } from '../src/team/rate-limit'

const base = { AGENT_REGISTER_DB: './x.db' }

describe('server configuration', () => {
  it('has safe defaults', () => {
    expect(loadServerConfig(base)).toMatchObject({ db: './x.db', port: 4747, host: '127.0.0.1', allowedHosts: [], trustProxy: false })
  })
  it('needs a database', () => {
    expect(() => loadServerConfig({})).toThrow(/AGENT_REGISTER_DB is not set/)
    expect(() => loadServerConfig({ AGENT_REGISTER_DB: 'mysql://x/y' })).toThrow(ConfigError)
  })
  it('checks the port', () => {
    for (const PORT of ['0', '70000', 'abc', '1.5']) expect(() => loadServerConfig({ ...base, PORT })).toThrow(/PORT/)
    expect(loadServerConfig({ ...base, PORT: '8080' }).port).toBe(8080)
  })
  it('wants allowed hosts when it listens beyond loopback', () => {
    expect(() => loadServerConfig({ ...base, HOST: '0.0.0.0' })).toThrow(/ALLOWED_HOSTS/)
    expect(loadServerConfig({ ...base, HOST: '0.0.0.0', AGENT_REGISTER_ALLOWED_HOSTS: 'Board.Example.com, localhost' }).allowedHosts).toEqual(['board.example.com', 'localhost'])
    expect(() => loadServerConfig({ ...base, AGENT_REGISTER_ALLOWED_HOSTS: 'https://x.com' })).toThrow(/not a host name/)
  })
  it('checks the public address', () => {
    const env = { ...base, AGENT_REGISTER_ALLOWED_HOSTS: 'board.example.com' }
    expect(loadServerConfig({ ...env, AGENT_REGISTER_PUBLIC_URL: 'https://board.example.com' }).publicUrl?.protocol).toBe('https:')
    expect(() => loadServerConfig({ ...env, AGENT_REGISTER_PUBLIC_URL: 'https://other.example.com' })).toThrow(/not in AGENT_REGISTER_ALLOWED_HOSTS/)
    expect(() => loadServerConfig({ ...env, AGENT_REGISTER_PUBLIC_URL: 'https://board.example.com/x' })).toThrow(/address only/)
    expect(() => loadServerConfig({ ...env, AGENT_REGISTER_PUBLIC_URL: 'nope' })).toThrow(/not an address/)
  })
})

describe('rate limiter', () => {
  it('blocks a key after max failures until the oldest ages out, and keeps keys apart', () => {
    let t = 0
    const r = new RateLimiter({ max: 3, windowMs: 1000, now: () => t })
    for (let i = 0; i < 3; i++) { expect(r.retryAfterMs('a')).toBe(0); r.fail('a'); t += 10 }
    expect(r.retryAfterMs('a')).toBeGreaterThan(0)
    expect(r.retryAfterMs('b')).toBe(0)
    t += 1000
    expect(r.retryAfterMs('a')).toBe(0)
  })
  it('remembers a bounded number of keys', () => {
    const r = new RateLimiter({ max: 1, windowMs: 1000, maxKeys: 5, now: () => 0 })
    for (let i = 0; i < 50; i++) r.fail(`k${i}`)
    expect(r.size).toBeLessThanOrEqual(5)
  })
})
