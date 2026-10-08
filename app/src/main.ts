import { serve } from '@hono/node-server'
import { createEventBus } from './core/bus'
import { createApp } from './server/app'
import { createWatcher } from './watcher'

const port = Number(process.env.PORT || 4747)
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  console.error(`PORT must be a number from 1 to 65535, not "${process.env.PORT}"`)
  process.exit(1)
}

// The watcher records what agents change directly in the files and feeds the live
// board. AGENT_REGISTER_WATCH=0 turns it off: pages still show the files as they are.
const bus = createEventBus()
const watcher = process.env.AGENT_REGISTER_WATCH === '0' ? undefined : createWatcher({ bus })

// Loopback only: the viewer reads and writes local files and has no accounts.
const server = serve({ fetch: createApp({ now: () => new Date(), bus, watcher }).fetch, port, hostname: '127.0.0.1' }, () => {
  console.log(`Agent Register viewer: http://localhost:${port}`)
  void watcher?.start()
})

// Open event streams would keep the server from closing, so the process is ended once the watcher has stopped.
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    watcher?.stop()
    server.close()
    process.exit(0)
  })
}

server.on('error', (err: NodeJS.ErrnoException) => {
  console.error(err.code === 'EADDRINUSE' ? `Port ${port} is already in use. Set PORT to another one.` : err.message)
  process.exit(1)
})
