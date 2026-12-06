// GET /healthz: for a container's health check and a load balancer. It needs no sign-in and says nothing about
// projects or people.
import { describe, expect, it } from 'vitest'
import { makeTeam } from './team-helpers'

describe('GET /healthz', () => {
  it('answers 200 with no sign-in, and nothing about projects or people', async () => {
    const t = await makeTeam()
    const res = await t.app.request('/healthz')
    expect(res.status).toBe(200)
    const text = await res.text()
    expect(JSON.parse(text)).toEqual({ status: 'ok' })
    for (const secret of ['demo', 'Demo', t.sz.person.name, t.sz.person.code, t.sz.token]) expect(text).not.toContain(secret)
    expect(res.headers.get('cache-control')).toBe('no-store')
  })

  it('answers 503 when the database does not answer', async () => {
    const t = await makeTeam()
    await t.db.close()
    const res = await t.app.request('/healthz')
    expect(res.status).toBe(503)
    const text = await res.text()
    expect(JSON.parse(text)).toEqual({ status: 'unavailable' })
    expect(text).not.toMatch(/sqlite|postgres|closed|error/i)
  })

  it('still refuses a request for a host name the server does not answer to', async () => {
    const t = await makeTeam()
    const res = await t.app.request('http://evil.example/healthz', { headers: { host: 'evil.example' } })
    expect(res.status).toBe(403)
  })

  it('is not a way to find out whether a project exists', async () => {
    const t = await makeTeam()
    expect((await t.app.request('/healthz?project=demo')).status).toBe(200)
    expect(await (await t.app.request('/healthz?project=nothing')).text()).toBe(await (await t.app.request('/healthz?project=demo')).text())
  })
})
