import type { Db } from './db'

export interface ProjectRow {
  id: string
  name: string
  createdAt: number
  rev: number
}

/** Add a project (an empty register) if it is not there yet. Returns true when this call made it. */
export async function createProject(db: Db, id: string, name: string = id, now: number = Date.now()): Promise<boolean> {
  if (!id) throw new Error('a project needs an ID')
  const r = await db.run('INSERT INTO projects (id, name, created_at, rev) VALUES (?, ?, ?, 0) ON CONFLICT (id) DO NOTHING', [id, name, now])
  return r.changes === 1
}

export async function getProject(db: Db, id: string): Promise<ProjectRow | undefined> {
  const r = await db.get<{ id: string; name: string; created_at: number; rev: number }>('SELECT id, name, created_at, rev FROM projects WHERE id = ?', [id])
  return r && { id: r.id, name: r.name, createdAt: Number(r.created_at), rev: Number(r.rev) }
}
