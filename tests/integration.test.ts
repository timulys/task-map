import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { call, launch, tool } from './helpers'
import type { Item, Snapshot } from '../packages/shared/model'
import { readFileSync } from 'node:fs'
import { noteSections, noteTitles } from '../apps/web/noteSections'
test('two MCP clients coordinate with browser API and retain exact history after restart', async () => {
  mkdirSync('.test-output', { recursive: true })
  const dir = mkdtempSync('.test-output/sqlite-')
  const path = dir + '/test.sqlite'
  let app = await launch(path)
  try {
    const [claude, codex] = await Promise.all([app.connect('claude'), app.connect('codex')])
    assert.equal((await claude.listTools()).tools.length, 6)
    assert.equal((await codex.listTools()).tools.length, 6)
    const p = await tool<Item>(claude, 'create_container', { kind: 'project', title: 'Test' })
    const w = await tool<Item>(codex, 'create_container', { kind: 'work', parentId: p.id, title: 'Release' })
    const idea = await tool<Item>(claude, 'capture_task', { title: 'Dry run', parentId: w.id })
    assert.equal(idea.status, 'candidate')
    const patch = { version: 1, id: idea.id, status: 'todo' }
    assert.equal((await call(codex, 'update_item', patch)).isError, true)
    const approved = await tool<Item>(codex, 'update_item', { ...patch, userConfirmed: true })
    assert.equal(approved.updatedBy, 'Codex')
    const race = await Promise.all([
      call(codex, 'update_item', { id: idea.id, version: 2, note: 'one' }),
      call(claude, 'update_item', { id: idea.id, version: 2, note: 'two' }),
    ])
    assert.equal(race.filter((r) => r.isError).length, 1)
    const stale = await fetch(app.url + '/api/items/' + idea.id, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ version: 2, status: 'done' }),
    })
    assert.equal(stale.status, 409)
    const state = (await (await fetch(app.url + '/api/state')).json()) as Snapshot
    assert.equal(state.revision, 5)
    assert.equal(state.items.at(-1)?.version, 3)
    await app.stop()
    app = await launch(path)
    const back = await app.connect('codex')
    const detail = await tool<{ item: Item; history: unknown[] }>(back, 'get_item', { id: idea.id })
    assert.deepEqual(detail.item, state.items.at(-1))
    assert.equal(detail.history.length, 3)
    const resumed = await tool<{ unfinished: Item[] }>(back, 'resume_work', { id: w.id })
    assert.equal(resumed.unfinished[0].note, detail.item.note)
    const waiting = await tool<Item>(back, 'update_item', {
      id: idea.id,
      version: detail.item.version,
      status: 'awaiting_verification',
    })
    const other = await app.connect('claude')
    const filtered = await tool<{ items: Item[] }>(other, 'list_items', {
      parentId: w.id,
      status: 'awaiting_verification',
    })
    assert.deepEqual(
      filtered.items.map((t) => [t.id, t.status]),
      [[idea.id, 'awaiting_verification']],
    )
    const onHold = await tool<{ total: number }>(other, 'list_items', { parentId: w.id, status: 'paused' })
    assert.equal(onHold.total, 0)
    const saved = await tool<{ item: Item }>(other, 'get_item', { id: idea.id })
    assert.deepEqual(saved.item, waiting)
  } finally {
    await app.stop()
    rmSync(dir, { recursive: true, force: true })
  }
})
test('MCP and web require explicit confirmation to discard a confirmed task', async () => {
  const app = await launch()
  try {
    const client = await app.connect('codex')
    const project = await tool<Item>(client, 'create_container', { kind: 'project', title: 'Team' })
    const work = await tool<Item>(client, 'create_container', {
      kind: 'work',
      title: 'Epic',
      parentId: project.id,
    })
    const created = await tool<Item>(client, 'capture_task', { parentId: work.id, title: 'Not mine' })
    const id = created.id
    await tool(client, 'update_item', { id, version: 1, status: 'todo', userConfirmed: true })
    const t = await tool<Item>(client, 'update_item', { id, version: 2, status: 'doing' })
    const discard = { id, version: t.version, status: 'discarded' }
    const web = await fetch(app.url + '/api/items/' + id, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(discard),
    })
    assert.equal(web.status, 400)
    assert.equal((await call(client, 'update_item', discard)).isError, true)
    assert.equal(
      (await call(client, 'update_item', { ...discard, version: 2, userConfirmed: true })).isError,
      true,
    )
    const gone = await tool<Item>(client, 'update_item', { ...discard, userConfirmed: true })
    assert.equal(gone.version, t.version + 1)
    assert.equal(gone.status, 'discarded')
    const visible = await tool<{ items: Item[] }>(client, 'list_items', { parentId: work.id })
    assert.deepEqual(visible.items, [])
    const hidden = await tool<{ items: Item[] }>(client, 'list_items', {
      parentId: work.id,
      status: 'discarded',
    })
    assert.deepEqual(
      hidden.items.map((i) => [i.id, i.version, i.status]),
      [[id, gone.version, 'discarded']],
    )
    const detail = await tool<{ item: Item }>(client, 'get_item', { id })
    assert.deepEqual(detail.item, gone)
    const { item } = await tool<{ item: Item }>(client, 'get_item', { id: work.id })
    assert.equal(item.status, 'todo')
  } finally {
    await app.stop()
  }
})

test('requests from other origins, unsupported protocols, and forged actor fields are rejected', async () => {
  const app = await launch()
  try {
    for (const path of ['/api/state', '/mcp/claude', '/api/events']) {
      const r = await fetch(app.url + path, { headers: { Origin: 'https://example.org' } })
      assert.equal(r.status, 403)
    }
    for (const invalid of [
      { links: ['javascript:alert(1)'] },
      { updatedBy: 'Claude' },
      { id: 4 },
      { title: '  ' },
    ]) {
      const r = await fetch(app.url + '/api/items', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind: 'project', title: 'X', ...invalid }),
      })
      assert.equal(r.status, 400)
    }
    assert.equal((await fetch(app.url + '/api/items', { method: 'POST', body: '{}' })).status, 415)
    assert.equal(((await (await fetch(app.url + '/api/state')).json()) as Snapshot).items.length, 0)
  } finally {
    await app.stop()
  }
})
test('the shared skill covers the same tools served to both agents', async () => {
  const skill = readFileSync('skills/task-map/SKILL.md', 'utf8')
  const app = await launch()
  try {
    const names = async (client: 'claude' | 'codex') =>
      (await (await app.connect(client)).listTools()).tools.map((tool) => tool.name).sort()
    const claude = await names('claude')
    assert.deepEqual(claude, await names('codex'))
    for (const name of claude) assert.ok(skill.includes(name), name)
  } finally {
    await app.stop()
  }
})

test('a second browser or agent cannot skip the user review step or leak scope through a status filter', async () => {
  const app = await launch()
  try {
    const client = await app.connect('claude')
    const p = await tool<Item>(client, 'create_container', { kind: 'project', title: 'P' })
    const w = await tool<Item>(client, 'create_container', { kind: 'work', title: 'W', parentId: p.id })
    const c = await tool<Item>(client, 'capture_task', { title: 'New', parentId: w.id })
    const other = await app.connect('codex')
    const r = await call(other, 'update_item', { id: c.id, version: c.version, status: 'doing' })
    assert.equal(r.isError, true)
    const waiting = await call(other, 'update_item', {
      id: c.id,
      version: c.version,
      status: 'awaiting_verification',
    })
    assert.equal(waiting.isError, true)
    const res = await tool<{ total: number }>(other, 'list_items', { status: 'todo' })
    assert.equal(res.total, 0)
    const saved = await tool<{ item: Item }>(other, 'get_item', { id: c.id })
    assert.equal(saved.item.status, 'candidate')
  } finally {
    await app.stop()
  }
})

test('MCP closure, default visibility and reopening survive a restart across clients', async () => {
  mkdirSync('.test-output', { recursive: true })
  const dir = mkdtempSync('.test-output/epic-')
  const file = dir + '/state.sqlite'
  let server = await launch(file)
  try {
    const a = await server.connect('claude')
    const p = await tool<Item>(a, 'create_container', { kind: 'project', title: 'p' })
    const w = await tool<Item>(a, 'create_container', { kind: 'work', title: 'w', parentId: p.id })
    const c = await tool<Item>(a, 'capture_task', { parentId: w.id, title: 'c' })
    const close = { id: w.id, version: 1, status: 'done' }
    assert.equal((await call(a, 'update_item', close)).isError, true)
    await tool(a, 'update_item', { ...close, userConfirmed: true })
    await server.stop()
    server = await launch(file)
    const b = await server.connect('codex')
    assert.equal((await tool<{ total: number }>(b, 'list_items', {})).total, 1)
    assert.equal((await tool<{ total: number }>(b, 'list_items', { includeArchived: true })).total, 3)
    const closed = await tool<{ items: Item[] }>(b, 'list_items', { kind: 'work', status: 'done' })
    assert.equal(closed.items[0].id, w.id)
    assert.equal((await tool<{ archivedWorkId: number }>(b, 'get_item', { id: c.id })).archivedWorkId, w.id)
    await tool(b, 'update_item', { id: w.id, version: 2, status: 'todo', userConfirmed: true })
    await tool(b, 'update_item', { id: c.id, version: 1, status: 'todo', userConfirmed: true })
    await tool(b, 'update_item', { id: c.id, version: 2, status: 'done' })
    const epic = await tool<{ item: Item }>(b, 'get_item', { id: w.id })
    assert.equal(epic.item.completedVia, 'automatic')
    assert.equal(epic.item.version, 4)
  } finally {
    await server.stop()
    rmSync(dir, { force: true, recursive: true })
  }
})

test('MCP clients share group order, leaf progress and subtree moves with the web API after restart', async () => {
  mkdirSync('.test-output', { recursive: true })
  const dir = mkdtempSync('.test-output/hierarchy-')
  const file = dir + '/test.sqlite'
  let server = await launch(file)
  try {
    const a = await server.connect('claude')
    const b = await server.connect('codex')
    const p = await tool<Item>(a, 'create_container', { kind: 'project', title: 'Sandbox' })
    const w = await tool<Item>(b, 'create_container', { kind: 'work', title: 'Rollout', parentId: p.id })
    const dev = await tool<Item>(a, 'create_container', {
      kind: 'group',
      title: 'Dev',
      parentId: w.id,
      sortOrder: 20,
    })
    const qa = await tool<Item>(b, 'create_container', {
      kind: 'group',
      title: 'QA',
      parentId: w.id,
      sortOrder: 10,
    })
    const makeTask = async (parentId: number, title: string, dependsOn: number[] = []) => {
      const draft = await tool<Item>(a, 'capture_task', {
        parentId,
        title,
        dependsOn,
        assignee: 'Claude',
        note: 'Keep me',
        links: ['https://example.org/ref'],
      })
      return tool<Item>(b, 'update_item', {
        id: draft.id,
        version: draft.version,
        status: 'todo',
        userConfirmed: true,
      })
    }
    const parent = await makeTask(dev.id, 'Feature')
    const t = await makeTask(parent.id, 'Test')
    const other = await makeTask(qa.id, 'Publish', [t.id])
    const cycle = await call(b, 'update_item', { id: parent.id, version: parent.version, parentId: t.id })
    assert.equal(cycle.isError, true)
    const move = await tool<Item>(a, 'update_item', {
      id: parent.id,
      version: parent.version,
      parentId: qa.id,
      sortOrder: 1,
    })
    assert.equal(move.parentId, qa.id)
    const patch = await fetch(server.url + '/api/items/' + t.id, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ version: t.version, status: 'done' }),
    })
    assert.equal(patch.status, 200)
    const webState = (await (await fetch(server.url + '/api/state')).json()) as Snapshot
    assert.deepEqual(
      webState.items.find((i) => i.id === move.id),
      move,
    )
    await server.stop()
    server = await launch(file)
    const client = await server.connect('codex')
    const groups = await tool<{ items: Item[] }>(client, 'list_items', { parentId: w.id, kind: 'group' })
    assert.deepEqual(
      groups.items.map((i) => [i.id, i.sortOrder]),
      [
        [qa.id, 10],
        [dev.id, 20],
      ],
    )
    const orderedGroups = await tool<{ items: Item[] }>(client, 'list_items', { kind: 'group' })
    assert.deepEqual(orderedGroups.items, groups.items)
    const overview = await tool<{ containers: Item[] }>(client, 'resume_work', {})
    assert.deepEqual(
      overview.containers.filter((i) => i.kind === 'group').map((i) => i.id),
      [qa.id, dev.id],
    )
    const tasks = await tool<{ items: Item[] }>(client, 'list_items', { parentId: qa.id })
    assert.deepEqual(
      tasks.items.map((i) => [i.id, i.dependsOn]),
      [
        [parent.id, []],
        [other.id, [t.id]],
      ],
    )
    const sub = await tool<{ item: Item; path: string[]; children: number[]; history: unknown[] }>(
      client,
      'get_item',
      { id: parent.id },
    )
    assert.deepEqual(sub.item, move)
    assert.equal(sub.history.length, 3)
    assert.deepEqual(sub.path, ['Sandbox', 'Rollout', 'QA', 'Feature'])
    assert.deepEqual(sub.children, [t.id])
    const handoff = await tool<{ progress: unknown; unfinished: Item[] }>(client, 'resume_work', { id: w.id })
    assert.deepEqual(handoff.progress, { done: 1, total: 2, percent: 50 })
    assert.deepEqual(
      handoff.unfinished.map((i) => i.id),
      [parent.id, other.id],
    )
  } finally {
    await server.stop()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('MCP detail notes keep the skill example readable and survive a status-only handoff', async () => {
  const skill = readFileSync('skills/task-map/SKILL.md', 'utf8')
  const example = skill.match(/```text\n(## 진행 내용\n[\s\S]*?)\n```/)?.[1]
  assert.ok(example)
  const sections = noteSections(example)
  assert.deepEqual(
    sections.map((s) => s.title),
    noteTitles,
  )
  assert.ok(sections[0].entries[0].text.split(/[.!?]\s+/).length >= 2)
  const note =
    example +
    '\n\n### 인수인계\n' +
    '후속 검토 내용을 보존합니다. '.repeat(16) +
    '\n마지막 근거도 유지합니다.'
  const service = await launch()
  try {
    const claude = await service.connect('claude')
    const codex = await service.connect('codex')
    const descriptions = new Set<string>()
    for (const client of [claude, codex]) {
      const { tools } = await client.listTools()
      for (const name of ['create_container', 'capture_task', 'update_item']) {
        const tool = tools.find((t) => t.name === name)
        assert.ok(tool)
        const field = tool.inputSchema.properties?.note as { description?: string }
        assert.ok(field.description)
        assert.ok(!tool.inputSchema.required?.includes('note'))
        descriptions.add(field.description)
      }
    }
    assert.equal(descriptions.size, 1)
    const p = await tool<Item>(claude, 'create_container', { kind: 'project', title: '샘플' })
    const w = await tool<Item>(claude, 'create_container', {
      kind: 'work',
      parentId: p.id,
      title: '검색 품질',
    })
    const task = await tool<Item>(claude, 'capture_task', { parentId: w.id, title: '검색 중복 제거', note })
    const resume = await tool<{ unfinished: Item[] }>(codex, 'resume_work', { id: w.id })
    assert.ok(resume.unfinished[0].note.length < note.length)
    const { item } = await tool<{ item: Item }>(codex, 'get_item', { id: task.id })
    assert.equal(item.note, note)
    await tool(codex, 'update_item', {
      id: item.id,
      version: item.version,
      status: 'todo',
      userConfirmed: true,
    })
    const after = await tool<{ item: Item }>(claude, 'get_item', { id: task.id })
    assert.equal(after.item.status, 'todo')
    assert.equal(after.item.note, note)
  } finally {
    await service.stop()
  }
})
