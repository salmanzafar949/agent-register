import type { Migration } from '../migrate'

// The event log and who is watching which card.
//
// `projects.event_seq` is the last event ID given out in the project. A unit of work that makes events reads it
// and raises it while it holds the project's write lock, so IDs are 1, 2, 3 ... with no gap, and a unit that
// rolls back gives none out. `events.rev` is the project's file revision after the change that made the event.
// `events.data` is the event's JSON, the same shape as a line of `history/<task id>.ndjson`.
// `events.task` is stored bytewise-sorted ("C" collation on PostgreSQL) so that "a card and its subtasks"
// (`<id>` and everything from `<id>.` up to `<id>/`) is one range.
//
// A subscription is one person's agent (or the board, agent `board`) watching one card. `cursor` is the last
// event ID it has been given; the inbox is every event on the card, and its subtasks, after the cursor.
export const migration: Migration = {
  id: 3,
  name: 'events and subscriptions',
  up: (dialect) => {
    const task = dialect === 'postgres' ? 'TEXT COLLATE "C"' : 'TEXT'
    return [
      'ALTER TABLE projects ADD COLUMN event_seq BIGINT NOT NULL DEFAULT 0',
      `CREATE TABLE events (
         project TEXT NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
         id BIGINT NOT NULL,
         at BIGINT NOT NULL,
         actor TEXT NOT NULL,
         type TEXT NOT NULL,
         task ${task} NOT NULL,
         data TEXT NOT NULL,
         rev BIGINT NOT NULL,
         PRIMARY KEY (project, id)
       )`,
      'CREATE INDEX events_by_task ON events (project, task, id)',
      `CREATE TABLE subscriptions (
         project TEXT NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
         person TEXT NOT NULL REFERENCES people (id) ON DELETE CASCADE,
         agent TEXT NOT NULL,
         task ${task} NOT NULL,
         cursor BIGINT NOT NULL,
         created_at BIGINT NOT NULL,
         PRIMARY KEY (project, person, agent, task)
       )`,
      'CREATE INDEX subscriptions_by_task ON subscriptions (project, task)',
    ]
  },
}
