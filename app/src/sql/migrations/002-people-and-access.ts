import type { Migration } from '../migrate'

// Who may use the server, and what they may see.
//
// `people.code` is the short code that stands in for initials in IDs and claim strings (2 to 8 lowercase letters
// or digits, unique). A person is disabled, never deleted, so that what they wrote keeps its name.
// `tokens.hash` is the SHA-256 (hex) of a token; the token itself is shown once, when made, and never stored.
// `project_members` says which projects a person may see: a person with no row for a project cannot tell it exists.
// `sessions.id` is the SHA-256 (hex) of the cookie value, for the same reason.
export const migration: Migration = {
  id: 2,
  name: 'people, tokens, membership and sessions',
  up: () => [
    `CREATE TABLE people (
       id TEXT PRIMARY KEY,
       name TEXT NOT NULL,
       code TEXT NOT NULL UNIQUE,
       created_at BIGINT NOT NULL,
       disabled SMALLINT NOT NULL DEFAULT 0 CHECK (disabled IN (0, 1))
     )`,
    `CREATE TABLE tokens (
       id TEXT PRIMARY KEY,
       person TEXT NOT NULL REFERENCES people (id) ON DELETE CASCADE,
       label TEXT NOT NULL DEFAULT '',
       hash TEXT NOT NULL UNIQUE,
       created_at BIGINT NOT NULL,
       last_used_at BIGINT,
       revoked SMALLINT NOT NULL DEFAULT 0 CHECK (revoked IN (0, 1))
     )`,
    'CREATE INDEX tokens_by_person ON tokens (person)',
    `CREATE TABLE project_members (
       project TEXT NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
       person TEXT NOT NULL REFERENCES people (id) ON DELETE CASCADE,
       PRIMARY KEY (project, person)
     )`,
    'CREATE INDEX members_by_person ON project_members (person)',
    `CREATE TABLE sessions (
       id TEXT PRIMARY KEY,
       person TEXT NOT NULL REFERENCES people (id) ON DELETE CASCADE,
       created_at BIGINT NOT NULL,
       expires_at BIGINT NOT NULL,
       last_seen_at BIGINT NOT NULL
     )`,
    'CREATE INDEX sessions_by_person ON sessions (person)',
    'CREATE INDEX sessions_by_expiry ON sessions (expires_at)',
  ],
}
