import type { Inspection, MemoryFound } from '../import'
import { IMPORT_FOLDER } from '../import'
import { formatSize, plural } from './layout'

/** What a finished import or add is told to the next page as: numbers and fixed codes, never text. */
export interface Done { reg?: boolean; moved?: number; skipped?: number; gitignore?: 'created' | 'added' | 'present' | null }

const GITIGNORE_CODE = { added: '1', created: '2' } as const

/** The query string (with its `?`, or empty) that carries what was done to the page the person lands on. */
export function noticeQuery(d: Done): string {
  const q = new URLSearchParams()
  if (d.reg) q.set('reg', '1')
  if (d.moved) q.set('moved', String(d.moved))
  if (d.skipped) q.set('skipped', String(d.skipped))
  if (d.gitignore === 'added' || d.gitignore === 'created') q.set('gi', GITIGNORE_CODE[d.gitignore])
  const s = q.toString()
  return s ? `?${s}` : ''
}

const count = (v: string | null): number => (v !== null && /^\d{1,6}$/.test(v) ? Number(v) : 0)

/** The sentence for the codes in a query string, or '' when there is nothing to say. Nothing in the query is printed as it is. */
export function noticeText(q: URLSearchParams): string {
  const parts: string[] = []
  if (q.get('reg') === '1') parts.push('created .register/')
  const moved = count(q.get('moved'))
  if (moved > 0) parts.push(`moved ${plural(moved, 'file')} from .memory/ to .register/artifacts/${IMPORT_FOLDER}/`)
  const gi = q.get('gi')
  if (gi === '1') parts.push('added .register/ to .gitignore')
  if (gi === '2') parts.push('created .gitignore with .register/ in it')
  if (parts.length === 0) return ''
  const joined = parts.length === 1 ? parts[0]! : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`
  let text = `${joined[0]!.toUpperCase()}${joined.slice(1)}.`
  const skipped = count(q.get('skipped'))
  if (skipped > 0) text += ` ${plural(skipped, 'entry', 'entries')} (links or other things that are not plain files) ${skipped === 1 ? 'was' : 'were'} left in .memory/, which was kept.`
  return text
}

/** A one-time line after something was done; it is built from the codes in the address. */
export function ImportNotice({ query }: { query: URLSearchParams }) {
  const text = noticeText(query)
  return text ? <p class="note ok" role="status">{text}</p> : null
}

/** What moving `.memory/` does, said once for the confirmation page and the page for a project already in the list. */
export function MemoryDetails({ found }: { found: MemoryFound }) {
  return (
    <>
      <p class="muted small">
        Found {plural(found.files, 'file')} ({formatSize(found.bytes)}). They will go to <span class="mono">.register/artifacts/{IMPORT_FOLDER}/</span>,
        keeping their folders, and appear under Artifacts and in search. They go under artifacts and not under memory because
        memory holds one file per task in a fixed format, and old session notes would show there as malformed.
      </p>
      {found.skipped > 0 && (
        <p class="muted small">{plural(found.skipped, 'link or other entry', 'links or other entries')} that {found.skipped === 1 ? 'is' : 'are'} not plain files will not be moved, and will stay in <span class="mono">.memory/</span>.</p>
      )}
      <p class="note">
        This moves the files. <span class="mono">.memory/</span> will no longer exist in the project root, and if{' '}
        <span class="mono">.memory/</span> is committed to Git the files will show there as deleted.
      </p>
    </>
  )
}

interface ConfirmProps {
  name: string
  /** The folder as it was typed, carried back unchanged. */
  path: string
  /** The folder as an absolute path, shown. */
  folder: string
  found: Inspection
  ticked: { gitignore: boolean; move: boolean }
  error?: string
}

/** The one page that lists what adding this project will do, with a box for each choice. */
export function AddConfirm({ name, path, folder, found, ticked, error }: ConfirmProps) {
  const back = `/?${new URLSearchParams({ name, path }).toString()}`
  return (
    <>
      <p class="crumb"><a href="/">Projects</a> / Add a project</p>
      <h1>Add {name}</h1>
      <p class="muted small mono wrap">{folder}</p>
      {error && <p class="note bad" role="alert">{error}</p>}
      <form method="post" action="/projects" class="stack">
        <input type="hidden" name="name" value={name} />
        <input type="hidden" name="path" value={path} />
        <input type="hidden" name="confirmed" value="1" />
        {found.needsRegister && (
          <p><span class="mono">.register/</span> will be created in this folder, with empty tasks, artifacts, memory, mistakes and sprints folders and their index files.</p>
        )}
        {found.gitignore && (
          <div class="option">
            <label class="check">
              <input type="checkbox" name="gitignore" value="1" checked={ticked.gitignore} />
              <span>Add <span class="mono">.register/</span> to <span class="mono">.gitignore</span></span>
            </label>
            <p class="muted small">The register is local by default and usually should not be committed; leave it unticked if the team commits its register.</p>
          </div>
        )}
        {found.memory && (
          <div class="option">
            <label class="check">
              <input type="checkbox" name="move" value="1" checked={ticked.move} />
              <span>Move <span class="mono">.memory/</span> into <span class="mono">.register/</span></span>
            </label>
            <MemoryDetails found={found.memory} />
          </div>
        )}
        <div class="row">
          <button type="submit">{found.needsRegister ? 'Create .register/ and add project' : 'Add project'}</button>
          <a class="btn ghost" href={back}>Cancel</a>
        </div>
      </form>
    </>
  )
}
