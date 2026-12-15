import { once } from 'node:events'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { makeApp } from '../apps/api/http'

export async function launch(db = ':memory:') {
  const instance = makeApp(db)
  const server = instance.app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (typeof address !== 'object' || !address) throw Error('missing local address')
  const url = 'http://127.0.0.1:' + address.port
  const clients: Client[] = []
  async function connect(name: 'codex' | 'claude') {
    const client = new Client({ name, version: '1.0' })
    clients.push(client)
    await client.connect(new StreamableHTTPClientTransport(new URL(url + '/mcp/' + name)))
    return client
  }
  async function stop() {
    await Promise.all(clients.map((c) => c.close()))
    instance.close()
    server.closeAllConnections()
    await new Promise<void>((r) => server.close(() => r()))
  }
  return { url, connect, stop }
}
export function call(client: Client, name: string, args: Record<string, unknown>) {
  return client.callTool({ name, arguments: args })
}
export async function tool<T>(client: Client, name: string, args: Record<string, unknown>): Promise<T> {
  const r = await call(client, name, args)
  const raw = (r.content as { text: string }[])[0].text
  if (r.isError) throw Error(raw)
  return JSON.parse(raw)
}
