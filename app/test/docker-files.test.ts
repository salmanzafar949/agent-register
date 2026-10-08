// The container files cannot be built by the tests, so these check what a mistake in them would break or leak.
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const APP = path.join(import.meta.dirname, '..')
const read = (f: string): string => fs.readFileSync(path.join(APP, f), 'utf8')

describe('Dockerfile', () => {
  const docker = read('Dockerfile')
  const copied = [...docker.matchAll(/^COPY (?:--from=\S+ )?(.+) \S+$/gm)].flatMap((m) => m[1]!.split(/\s+/))

  it('copies what the server needs to start: package files, tsconfig.json (tsx reads the JSX settings from it), bin and src', () => {
    for (const f of ['package.json', 'tsconfig.json', 'bin', 'src']) expect(copied, f).toContain(f)
    for (const f of copied.filter((c) => !c.startsWith('/app/'))) expect(fs.existsSync(path.join(APP, f)), f).toBe(true)
  })

  it('installs only what runs the server, and tsx is one of those', () => {
    expect(docker).toMatch(/npm ci --omit=dev/)
    expect(JSON.parse(read('package.json')).dependencies.tsx).toBeTruthy()
  })

  it('runs as an unprivileged user, on Node 22, with a health check on /healthz', () => {
    expect(docker).toMatch(/^USER node$/m)
    expect(docker).toMatch(/^FROM node:22/m)
    expect(docker).toMatch(/HEALTHCHECK[^\n]*\\\n[^\n]*\/healthz/)
    expect(docker).toMatch(/ENTRYPOINT \["node", "bin\/register-server\.mjs"\]/)
  })

  it('holds no secret: no token, password or database address with a password', () => {
    expect(docker).not.toMatch(/agr_[A-Za-z0-9_-]{20}|whsec_|postgres:\/\/[^\s"']*:[^\s"'@]+@/)
    expect(docker).not.toMatch(/^(ARG|ENV)[^\n]*(PASSWORD|TOKEN|SECRET)/m)
  })

  it('names files the entry point exists for', () => {
    expect(fs.existsSync(path.join(APP, 'bin/register-server.mjs'))).toBe(true)
  })
})

describe('.dockerignore', () => {
  const lines = read('.dockerignore').split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#'))
  it('keeps registers, tests, dependencies, databases, backups and local settings out of the image', () => {
    for (const entry of ['.register', 'node_modules', 'test', '.env', '*.db', '*.arbak']) expect(lines, entry).toContain(entry)
  })
})

describe('compose.yaml', () => {
  const compose = read('compose.yaml')
  const db = /^ {2}db:\n((?: {4}.*\n|\n)+)/m.exec(compose)![1]!
  const server = /^ {2}server:\n((?: {4}.*\n|\n)+)/m.exec(compose)![1]!

  it('does not publish PostgreSQL to the host, and keeps it on a private network with no way out', () => {
    expect(db).not.toMatch(/^ {4}ports:/m)
    expect(db).toMatch(/- private/)
    expect(db).not.toMatch(/- edge/)
    expect(compose).toMatch(/private:\n {4}internal: true/)
    expect(db).toMatch(/image: postgres:16$/m)
  })

  it('takes the secrets and the addresses from .env, and has a default for none of the secrets', () => {
    expect(compose).toMatch(/POSTGRES_PASSWORD: \$\{POSTGRES_PASSWORD:\?/)
    expect(server).toMatch(/AGENT_REGISTER_DB: postgres:\/\/register:\$\{POSTGRES_PASSWORD\}@db:5432\/register/)
    expect(server).toMatch(/AGENT_REGISTER_ALLOWED_HOSTS: \$\{AGENT_REGISTER_ALLOWED_HOSTS:\?/)
    expect(server).toMatch(/AGENT_REGISTER_PUBLIC_URL: \$\{AGENT_REGISTER_PUBLIC_URL/)
    expect(server).toMatch(/HOST: 0\.0\.0\.0/)
  })

  it('publishes the server on the loopback address of the host unless told otherwise, restarts both services, and keeps PostgreSQL data in a named volume', () => {
    expect(server).toMatch(/\$\{REGISTER_BIND:-127\.0\.0\.1\}/)
    expect(compose.match(/restart: unless-stopped/g)).toHaveLength(2)
    expect(db).toMatch(/db-data:\/var\/lib\/postgresql\/data/)
    expect(compose).toMatch(/^volumes:\n {2}db-data/m)
  })

  it('shows the single-container SQLite variant in a comment', () => {
    expect(compose).toMatch(/# +docker run -d --name agent-register/)
    expect(compose).toMatch(/-v agent-register-data:\/data/)
  })
})

describe('.env.example', () => {
  const env = read('.env.example')
  it('has a placeholder for every variable compose.yaml asks for, and says to change the password', () => {
    for (const v of ['POSTGRES_PASSWORD', 'AGENT_REGISTER_ALLOWED_HOSTS', 'AGENT_REGISTER_PUBLIC_URL', 'REGISTER_BIND', 'REGISTER_PORT']) expect(env, v).toMatch(new RegExp(`^${v}=`, 'm'))
    expect(env).toMatch(/Change it/)
    expect(env).toMatch(/^POSTGRES_PASSWORD=change-this/m)
  })
})
