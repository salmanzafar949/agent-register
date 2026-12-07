import { createServer } from 'node:http'
import { systemClock } from '../clock.js'
import { createStore } from '../store.js'
import { createApp } from './app.js'

const inject = createApp({ store: createStore({ env: 'test' }), clock: systemClock })

createServer(async (req, res) => {
  let raw = ''
  for await (const chunk of req) raw += chunk
  let body
  try { body = raw ? JSON.parse(raw) : undefined } catch { body = undefined }
  const out = await inject({ method: req.method, path: req.url.split('?')[0], body })
  res.writeHead(out.status, { 'content-type': 'application/json' })
  res.end(JSON.stringify(out.body))
}).listen(Number(process.env.PORT || 3000))
