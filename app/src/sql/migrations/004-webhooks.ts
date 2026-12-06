import type { Migration } from '../migrate'

// Webhooks: where a project's events are posted, and the queue of posts.
//
// A webhook belongs to a project. `secret` is stored as given, not hashed: it is the key the server signs each request
// with (HMAC), so it must be readable by the server. `types` is a comma-separated list of event types (NULL: all) and
// `card` a card ID whose events, and its subtasks', are sent (NULL: all). `enabled` is 1 or 0; a webhook the server turned
// off after many failed deliveries in a row has a `disabled_reason`. `failure_streak` counts deliveries given up on since
// the last one that arrived.
//
// A delivery is one event for one webhook, queued in the same transaction that stored the event. `state` is
// pending, delivered or failed. A pending delivery is due at `next_attempt`; a worker that takes one pushes
// `next_attempt` out by a lease, so that no second worker sends it while the first is, and a crashed worker's delivery
// becomes due again. `event_id` 0 is a test ping, which has no event in the log.
export const migration: Migration = {
  id: 4,
  name: 'webhooks',
  up: () => [
    `CREATE TABLE webhooks (
       id TEXT PRIMARY KEY,
       project TEXT NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
       url TEXT NOT NULL,
       secret TEXT NOT NULL,
       types TEXT,
       card TEXT,
       enabled INTEGER NOT NULL DEFAULT 1,
       failure_streak INTEGER NOT NULL DEFAULT 0,
       disabled_reason TEXT,
       created_at BIGINT NOT NULL,
       created_by TEXT NOT NULL
     )`,
    'CREATE INDEX webhooks_by_project ON webhooks (project)',
    `CREATE TABLE webhook_deliveries (
       id TEXT PRIMARY KEY,
       webhook TEXT NOT NULL REFERENCES webhooks (id) ON DELETE CASCADE,
       event_id BIGINT NOT NULL,
       attempts INTEGER NOT NULL DEFAULT 0,
       next_attempt BIGINT NOT NULL,
       state TEXT NOT NULL,
       last_status INTEGER,
       last_error TEXT,
       created_at BIGINT NOT NULL,
       updated_at BIGINT NOT NULL
     )`,
    'CREATE INDEX webhook_deliveries_due ON webhook_deliveries (state, next_attempt)',
    'CREATE INDEX webhook_deliveries_by_webhook ON webhook_deliveries (webhook, event_id)',
  ],
}
