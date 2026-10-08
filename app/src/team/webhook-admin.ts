// What the webhooks page of the board may do: read a project's webhooks, turn one off or on, send a test.
// A webhook is added and removed on the command line only, so that whoever can give the server an outbound address
// is whoever runs it. Every call checks that the person is a member of the project.
import type { DeliveryView, Viewer, WebhookAdmin, WebhookView } from '../server/workspace'
import type { Db } from '../sql/db'
import { isMember } from '../sql/people'
import { type Delivery, deliveriesOf, getWebhook, listWebhooks, sendPing, setWebhookEnabled } from './webhooks'
import type { Sender } from './webhook-send'

const view = (d: Delivery): DeliveryView => ({ at: d.updatedAt, eventId: d.eventId, state: d.state, attempts: d.attempts, status: d.lastStatus, error: d.lastError })

export function webhookAdminOf(db: Db, sender: Sender, now: () => number): WebhookAdmin {
  const member = async (viewer: Viewer, project: string): Promise<boolean> => viewer.personId !== undefined && isMember(db, project, viewer.personId)
  const owned = async (viewer: Viewer, project: string, id: string) => {
    if (!(await member(viewer, project))) return undefined
    const w = await getWebhook(db, id)
    return w && w.project === project ? w : undefined
  }
  return {
    async list(viewer, project) {
      if (!(await member(viewer, project))) return []
      const out: WebhookView[] = []
      for (const w of await listWebhooks(db, project)) {
        const [last] = await deliveriesOf(db, w.id, 1, 'tried')
        const pending = Number((await db.get<{ n: number }>("SELECT COUNT(*) AS n FROM webhook_deliveries WHERE webhook = ? AND state = 'pending'", [w.id]))?.n ?? 0)
        out.push({
          id: w.id, url: w.url, enabled: w.enabled, disabledReason: w.disabledReason, types: w.types, card: w.card, createdAt: w.createdAt,
          createdBy: w.createdBy, pending, last: last ? view(last) : undefined, failures: (await deliveriesOf(db, w.id, 5, 'failed')).map(view),
        })
      }
      return out
    },
    async setEnabled(viewer, project, id, enabled) {
      return (await owned(viewer, project, id)) ? setWebhookEnabled(db, id, enabled) : false
    },
    async test(viewer, project, id) {
      const w = await owned(viewer, project, id)
      return w ? sendPing(db, sender, w, now()) : undefined
    },
  }
}
