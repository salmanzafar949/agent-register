import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { Context, Hono } from 'hono'
import { page } from './context'
import { FolderIcon } from './icons'
import { Chip, Layout } from './layout'

const MAX_FOLDERS = 500
// A folder with one of these in it looks like a project.
const PROJECT_MARKERS = ['.git', 'package.json', 'AGENTS.md', 'CLAUDE.md', 'pyproject.toml', 'Cargo.toml', 'go.mod', 'pom.xml']

const enc = encodeURIComponent

interface Folder { name: string; link: boolean }

const isDir = (p: string): boolean => {
  try {
    return fs.statSync(p).isDirectory()
  } catch {
    return false
  }
}

function link(dir: string, hidden: boolean, name: string): string {
  return `/browse?path=${enc(dir)}${hidden ? '&hidden=1' : ''}${name ? `&name=${enc(name)}` : ''}`
}

function Refused({ message }: { message: string }) {
  return (
    <Layout title="Choose a folder" onList crumb="Choose a folder">
      <p class="crumb"><a href="/">Projects</a> / Choose a folder</p>
      <h1>Choose a folder</h1>
      <p class="note bad" role="alert">{message}</p>
      <p><a class="btn ghost" href={link(os.homedir(), false, '')}>Go to your home folder</a></p>
    </Layout>
  )
}

function Picker({ dir, hidden, name, folders, more, problem }: { dir: string; hidden: boolean; name: string; folders: Folder[]; more: boolean; problem?: string }) {
  const parent = path.dirname(dir)
  const root = path.parse(dir).root
  // The breadcrumb: each part of the path is a link to that folder.
  const parts = dir.slice(root.length).split(path.sep).filter(Boolean)
  const crumbs = [{ label: root, to: root }, ...parts.map((p, i) => ({ label: p, to: path.join(root, ...parts.slice(0, i + 1)) }))]
  const hasRegister = isDir(path.join(dir, '.register'))
  const chosen = name || path.basename(dir)
  return (
    <Layout title="Choose a folder" onList crumb="Choose a folder">
      <p class="crumb"><a href="/">Projects</a> / Choose a folder</p>
      <h1>Choose a folder</h1>
      <nav class="pathbar" aria-label="Path">
        {crumbs.map((c, i) => (
          <>
            {i > 1 && <span class="muted">{path.sep}</span>}
            {i === crumbs.length - 1 && i > 0 ? <strong class="mono">{c.label}</strong> : <a class="mono" href={link(c.to, hidden, name)}>{c.label}</a>}
          </>
        ))}
      </nav>
      <div class="row end">
        {dir !== parent && <a class="btn ghost" href={link(parent, hidden, name)}>Up</a>}
        <a class="btn" href={`/?path=${enc(dir)}${chosen ? `&name=${enc(chosen)}` : ''}#add-project`}>Use this folder</a>
        {hasRegister && <Chip tone="ok">This folder has a register</Chip>}
        <a class="btn ghost" href={hidden ? link(dir, false, name) : link(dir, true, name)}>{hidden ? 'Hide hidden folders' : 'Show hidden folders'}</a>
      </div>
      {problem
        ? <p class="note bad" role="alert">This folder {problem}</p>
        : folders.length === 0
          ? <p class="empty-state">No folders in here.</p>
          : (
            <ul class="folders">
              {folders.map((f) => {
                const abs = path.join(dir, f.name)
                const reg = isDir(path.join(abs, '.register'))
                const proj = !reg && PROJECT_MARKERS.some((m) => fs.existsSync(path.join(abs, m)))
                return (
                  <li>
                    <FolderIcon />
                    <a class="folder" href={link(abs, hidden, name)}>{f.name}</a>
                    {f.link && <Chip>link</Chip>}
                    {reg && <Chip tone="ok">has a register</Chip>}
                    {proj && <span class="muted small">project</span>}
                  </li>
                )
              })}
            </ul>
          )}
      {more && <p class="muted small">Only the first {MAX_FOLDERS} folders are shown. Type a path below to go further.</p>}
      <form method="get" action="/browse" class="row end panel">
        <label class="grow">Go to a path<input type="text" name="path" value={dir} spellcheck={false} /></label>
        <input type="hidden" name="name" value={name} />
        {hidden && <input type="hidden" name="hidden" value="1" />}
        <button type="submit">Go</button>
      </form>
    </Layout>
  )
}

function browse(c: Context) {
  const asked = c.req.query('path') || os.homedir()
  const hidden = c.req.query('hidden') === '1'
  const name = c.req.query('name') ?? ''
  if (asked.includes('\0') || !path.isAbsolute(asked)) return page(c, <Refused message="That is not a full path. A path starts at the top of the disk, like /Users/you/project." />, 400)
  let dir: string
  try {
    dir = fs.realpathSync(path.resolve(asked))
    if (!fs.statSync(dir).isDirectory()) throw new Error('not a folder')
  } catch {
    return page(c, <Refused message="That is not a folder that exists." />, 400)
  }
  let entries: fs.Dirent[]
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true })
  } catch {
    return page(c, <Picker dir={dir} hidden={hidden} name={name} folders={[]} more={false} problem="cannot be read. Go up, or type another path." />)
  }
  const all: Folder[] = entries
    .filter((e) => (hidden || !e.name.startsWith('.')) && (e.isDirectory() || (e.isSymbolicLink() && isDir(path.join(dir, e.name)))))
    .map((e) => ({ name: e.name, link: e.isSymbolicLink() }))
    .sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()) || a.name.localeCompare(b.name))
  return page(c, <Picker dir={dir} hidden={hidden} name={name} folders={all.slice(0, MAX_FOLDERS)} more={all.length > MAX_FOLDERS} />)
}

/**
 * The folder picker. It lists folders on the machine the server runs on, so it only makes
 * sense when the app runs for one person on their own computer, which is the only mode there
 * is. A later server mode must leave this registration out. GET only, read-only, names only.
 */
export function browseRoutes(app: Hono): void {
  app.get('/browse', browse)
}
