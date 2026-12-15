import { mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { makeApp } from './http'

process.umask(0o077)
const db = process.env.TASK_MAP_DB || resolve('data/dev.sqlite')
if (db !== ':memory:') mkdirSync(dirname(db), { recursive: true })
const port = Number(process.env.TASK_MAP_PORT ?? 43128)
const app = makeApp(db, process.env.TASK_MAP_INSTANCE)
const server = app.app.listen(port, '127.0.0.1', () => {
  console.log('Task Map http://127.0.0.1:' + port)
})
let closing = false
function shutdown() {
  if (closing) return
  closing = true
  server.close()
  app.close()
  server.closeAllConnections()
}
for (const signal of ['SIGTERM', 'SIGINT'] as const) process.once(signal, shutdown)
