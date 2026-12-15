import manifest from '../../package.json' with { type: 'json' }
import express, { type Response, type ErrorRequestHandler } from 'express'
import { fileURLToPath } from 'node:url'
import { z } from 'zod'
import { Store, Problem, editItem, idField, newItem } from './store'
import { mcpRequest, message } from '../mcp/server'
import type { Actor } from '../../packages/shared/model'

const webEdit = editItem.extend({ userConfirmed: z.boolean().optional() })

export function makeApp(file: string, instance?: string) {
  const store = new Store(file)
  const app = express()
  app.disable('x-powered-by')
  const peers = new Set<Response>()
  const lastSeen: Partial<Record<Actor, string>> = {}
  const publish = () => {
    for (const p of peers) p.write('data: refresh\n\n')
  }
  const keep = setInterval(() => {
    for (const p of peers) p.write(': ping\n\n')
  }, 20000)
  keep.unref()
  app.use((req, res, next) => {
    const port = req.socket.localPort
    const hosts = [`127.0.0.1:${port}`, `localhost:${port}`]
    const origin = req.get('origin')
    if (
      !hosts.includes(req.get('host') ?? '') ||
      (origin && !hosts.some((h) => origin === 'http://' + h)) ||
      req.get('sec-fetch-site') === 'cross-site'
    ) {
      res.status(403).json({ error: '로컬 접근만 허용합니다.' })
      return
    }
    if (['POST', 'PATCH', 'PUT'].includes(req.method) && !req.is('application/json')) {
      res.status(415).json({ error: 'JSON 요청을 사용해 주세요.' })
      return
    }
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; frame-ancestors 'none'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; object-src 'none'; base-uri 'none'",
    )
    res.setHeader('Cache-Control', 'no-store')
    next()
  })
  app.use(express.json({ limit: '160kb' }))
  app.get('/api/health', (_req, res) =>
    res.json({ service: 'task-map', version: manifest.version, instance, pid: process.pid }),
  )
  app.get('/api/state', (_req, res) => res.json({ ...store.snapshot(), lastSeen }))
  app.get('/api/events', (req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', Connection: 'keep-alive' })
    peers.add(res)
    res.write('data: hello\n\n')
    req.on('close', () => peers.delete(res))
  })
  app.get('/api/history', (req, res) => {
    const id = req.query.id ? idField.parse(Number(req.query.id)) : undefined
    const before = req.query.before ? idField.parse(Number(req.query.before)) : undefined
    res.json(store.changes(id, before))
  })
  app.post('/api/items', (req, res) => {
    const item = store.save(newItem.parse(req.body), '나')
    publish()
    res.status(201).json(item)
  })
  app.patch('/api/items/:id', (req, res) => {
    const { userConfirmed, ...patch } = webEdit.parse({ ...req.body, id: Number(req.params.id) })
    const item = store.save(patch, '나', userConfirmed)
    publish()
    res.json(item)
  })
  for (const agent of ['Codex', 'Claude'] as const) {
    const url = '/mcp/' + agent.toLowerCase()
    app.post(url, async (req, res) => {
      if (req.body?.method === 'initialize' || req.body?.method === 'tools/call') {
        lastSeen[agent] = new Date().toISOString()
        publish()
      }
      await mcpRequest(req, res, store, agent, publish)
    })
    app.all(url, (_req, res) => res.status(405).set('Allow', 'POST').end())
  }
  app.use(express.static(fileURLToPath(new URL('../../dist/', import.meta.url))))
  const errorHandler: ErrorRequestHandler = (e, _req, res, _next) => {
    if (res.headersSent) {
      res.end()
      return
    }
    const code =
      e instanceof Problem
        ? e.code
        : e instanceof z.ZodError
          ? 400
          : e.status === 413
            ? 413
            : e.status === 400
              ? 400
              : 500
    res.status(code).json({ error: e instanceof SyntaxError ? 'JSON 형식을 확인해 주세요.' : message(e) })
  }
  app.use(errorHandler)
  return {
    app,
    store,
    close: () => {
      clearInterval(keep)
      for (const p of peers) p.end()
      store.db.close()
    },
  }
}
