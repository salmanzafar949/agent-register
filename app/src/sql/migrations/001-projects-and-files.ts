import type { Migration } from '../migrate'

// A project is a register. `rev` is its revision counter: it goes up by one for every file change.
//
// A file row is kept when the file is removed (`deleted` = 1, empty content) so that "changed since revision N"
// can say the file went away. `path` is stored as `normalizePath` returns it. It sorts bytewise (BINARY in SQLite,
// "C" in PostgreSQL), so the files under a folder are one range of the primary key: path >= 'dir/' and path < 'dir0'
// ('0' is the character after '/'). That range read is the "children of a folder" index. `files_by_rev` is the
// "changed since revision N" index.
export const migration: Migration = {
  id: 1,
  name: 'projects and files',
  up: (dialect) => {
    const bytes = dialect === 'postgres' ? 'BYTEA' : 'BLOB'
    const path = dialect === 'postgres' ? 'TEXT COLLATE "C"' : 'TEXT'
    return [
      `CREATE TABLE projects (
         id TEXT PRIMARY KEY,
         name TEXT NOT NULL,
         created_at BIGINT NOT NULL,
         rev BIGINT NOT NULL DEFAULT 0
       )`,
      `CREATE TABLE files (
         project TEXT NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
         path ${path} NOT NULL,
         content ${bytes} NOT NULL,
         size BIGINT NOT NULL,
         hash TEXT NOT NULL,
         rev BIGINT NOT NULL,
         changed_at BIGINT NOT NULL,
         changed_by TEXT,
         deleted SMALLINT NOT NULL DEFAULT 0 CHECK (deleted IN (0, 1)),
         PRIMARY KEY (project, path)
       )`,
      'CREATE INDEX files_by_rev ON files (project, rev)',
    ]
  },
}
