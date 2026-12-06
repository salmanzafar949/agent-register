// The webhooks page: a project's webhooks with the last result of each and its recent failures, and buttons to turn
// one off or on and to send a test. Adding and removing a webhook is for whoever runs the server (the command line).
import type { Hono } from 'hono'
import { HTTPException } from 'hono/http-exception'
import { type Deps, type Opened, open, page, workspaceOf } from './context'
import { Chip, plural } from './layout'
import { Shell } from './read-routes'
import type { DeliveryView, WebhookView } from './workspace'

const enc = encodeURIComponent
const baseOf = (o: Opened) => `/p/${enc(o.project.id)}`
const stamp = (ms: number) => `${new Date(ms).toISOString().replace('T', ' ').slice(0, 19)} UTC`

const resultOf = (d: DeliveryView): string => {
  const what = d.eventId === 0 ? 'test ping' : `event ${d.eventId}`
  const how = d.status ? `answered ${d.status}` : d.error ?? 'no answer'
  return `${what}: ${d.state === 'pending' ? 'will retry' : d.state}, ${how}`
}

function Delivery({ d }: { d: DeliveryView }) {
  return (
    <li>
      <span class="mono small muted">{stamp(d.at)}</span> {resultOf(d)}
      {d.attempts > 1 && <span class="muted small"> ({d.attempts} tries)</span>}
    </li>
  )
}

function WebhookPanel({ o, w }: { o: Opened; w: WebhookView }) {
  const action = (what: string) => `${baseOf(o)}/webhooks/${enc(w.id)}/${what}`
  return (
    <article class="panel stack" data-webhook={w.id}>
      <div class="row">
        <span class="mono name">{w.url}</span>
        {w.enabled ? <Chip tone="ok">on</Chip> : <Chip tone="bad">off</Chip>}
        <Chip>{w.types ? w.types.join(', ') : 'all events'}</Chip>
        {w.card && <Chip>card {w.card} and its subtasks</Chip>}
        {w.pending > 0 && <Chip tone="warn">{plural(w.pending, 'delivery', 'deliveries')} waiting</Chip>}
      </div>
      {!w.enabled && w.disabledReason && <p class="muted small">Off: {w.disabledReason}. Events made while it is off are not sent.</p>}
      <p class="small">
        <strong>Last result: </strong>
        {w.last ? <><span class="mono small muted">{stamp(w.last.at)}</span> {resultOf(w.last)}</> : <span class="muted">nothing has been sent yet</span>}
      </p>
      {w.failures.length > 0 && (
        <div>
          <p class="small"><strong>Recent failures</strong></p>
          <ul class="quiet small">{w.failures.map((d) => <Delivery d={d} />)}</ul>
        </div>
      )}
      <div class="actions row">
        <form method="post" action={action(w.enabled ? 'disable' : 'enable')}>
          <button type="submit" class="ghost">{w.enabled ? 'Turn off' : 'Turn on'}</button>
        </form>
        <form method="post" action={action('test')}>
          <button type="submit" class="ghost">Send a test</button>
        </form>
        <span class="muted small">Added {stamp(w.createdAt)}</span>
      </div>
    </article>
  )
}

export function webhookRoutes(app: Hono, deps: Deps): void {
  app.get('/p/:p/webhooks', async (c) => {
    const o = await open(c, deps)
    const admin = workspaceOf(c).webhooks
    if (!admin) throw new HTTPException(404, { message: 'Webhooks need the server' })
    const hooks = await admin.list(o.viewer, o.project.id)
    return page(c, (
      <Shell o={o} title="Webhooks" section="webhooks">
        <div class="head">
          <h1>Webhooks</h1>
          <Chip>{plural(hooks.length, 'webhook')}</Chip>
        </div>
        <p class="lede">
          Every event in this project is posted, signed, to each webhook below. Whoever runs the server adds and removes them on its command
          line: <span class="mono">register-server webhook add {o.project.id} &lt;url&gt;</span>.
        </p>
        {hooks.length === 0
          ? <p class="empty-state">No webhooks. Nothing is sent anywhere.</p>
          : <div class="stack">{hooks.map((w) => <WebhookPanel o={o} w={w} />)}</div>}
      </Shell>
    ))
  })

  for (const what of ['enable', 'disable', 'test'] as const) {
    app.post(`/p/:p/webhooks/:id/${what}`, async (c) => {
      const o = await open(c, deps)
      const admin = workspaceOf(c).webhooks
      if (!admin) throw new HTTPException(404, { message: 'Webhooks need the server' })
      const id = c.req.param('id') ?? ''
      const done = what === 'test' ? await admin.test(o.viewer, o.project.id, id) : await admin.setEnabled(o.viewer, o.project.id, id, what === 'enable')
      if (!done) throw new HTTPException(404, { message: 'Webhook not found' })
      return c.redirect(`${baseOf(o)}/webhooks`, 303)
    })
  }
}
