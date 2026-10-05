import { serve } from '@hono/node-server'
import { createApp } from './server/app'

const port = Number(process.env.PORT || 4747)
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  console.error(`PORT must be a number from 1 to 65535, not "${process.env.PORT}"`)
  process.exit(1)
}

// Loopback only: the viewer reads and writes local files and has no accounts.
const server = serve({ fetch: createApp().fetch, port, hostname: '127.0.0.1' }, () => {
  console.log(`Agent Register viewer: http://localhost:${port}`)
})

server.on('error', (err: NodeJS.ErrnoException) => {
  console.error(err.code === 'EADDRINUSE' ? `Port ${port} is already in use. Set PORT to another one.` : err.message)
  process.exit(1)
})
