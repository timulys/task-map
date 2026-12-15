import { test, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { Store, Problem, type EditItem } from '../apps/api/store'
import { indexTree, type Actor, type Item, type Status } from '../packages/shared/model'

let s: Store
beforeEach(() => {
  s = new Store(':memory:')
})
afterEach(() => {
  s.db.close()
})

const fails = (fn: () => unknown, msg: RegExp, code = 400) =>
  assert.throws(fn, (e: unknown) => e instanceof Problem && e.code === code && msg.test(e.message))
const base = () => {
  const p = s.save({ kind: 'project', title: 'P' }, '나')
  const w = s.save({ kind: 'work', title: 'W', parentId: p.id }, '나')
  return { p, w }
}
const task = (
  parentId: number,
  title: string,
  status: Status = 'todo',
  actor: Actor = '나',
  dependsOn: number[] = [],
) => s.save({ kind: 'task', title, parentId, status, dependsOn }, actor)
const edit = (i: Item, patch: Omit<EditItem, 'id' | 'version'>, actor: Actor = '나', confirmed = false) =>
  s.save({ id: i.id, version: i.version, ...patch }, actor, confirmed)

test('nests items only under valid parent kinds and confirmed parents', () => {
  const { p, w } = base()
  const t = task(w.id, 'T')
  const idea = task(t.id, 'Idea', 'candidate')
  const child = task(t.id, 'Child')
  fails(() => s.save({ kind: 'task', title: 'X', parentId: p.id }, '나'), /프로젝트 아래에/)
  fails(() => s.save({ kind: 'work', title: 'X', parentId: w.id }, '나'), /프로젝트 아래에/)
  fails(() => s.save({ kind: 'project', title: 'X', parentId: p.id }, '나'), /프로젝트 아래에/)
  fails(() => s.save({ kind: 'work', title: 'X', parentId: p.id, status: 'doing' }, '나'), /작업에만/)
  fails(() => task(idea.id, 'Deep'), /상위 작업을 먼저 확정/)
  fails(() => edit(t, { status: 'done' }), /하위 작업을 먼저 완료/)
  assert.deepEqual(
    s.resume(child.id).path.map((i) => i.title),
    ['P', 'W', 'T', 'Child'],
  )
})

test('agents need explicit confirmation to commit or discard tasks', () => {
  const { w } = base()
  const c = edit(task(w.id, 'Idea', 'candidate', 'Claude'), { note: 'draft' }, 'Claude')
  fails(() => task(w.id, 'Direct', 'todo', 'Codex'), /명시적인 결정/)
  fails(() => edit(c, { status: 'todo' }, 'Claude'), /명시적인 결정/)
  fails(() => edit(c, { status: 'discarded' }, 'Codex'), /명시적인 결정/)
  assert.equal(edit(c, { status: 'todo' }, 'Claude', true).status, 'todo')
  assert.equal(
    s.save({ kind: 'task', title: 'Direct', parentId: w.id, status: 'todo' }, 'Codex', true).status,
    'todo',
  )
  assert.equal(task(w.id, 'Mine').status, 'todo')
})

test('rejects stale versions, missing items and duplicate sibling titles', () => {
  const { p, w } = base()
  const t = task(w.id, 'Alpha Task')
  assert.equal(edit(t, { note: 'n' }).version, 2)
  fails(() => edit(t, { note: 'late' }), /다른 사용자가 수정/, 409)
  fails(() => s.save({ id: 999, version: 1, note: '' }, '나'), /찾을 수 없습니다/, 404)
  fails(() => task(w.id, ' ALPHA  task '), /동일한 이름/, 409)
  const w2 = s.save({ kind: 'work', title: 'W2', parentId: p.id }, '나')
  assert.ok(task(w2.id, 'alpha task').id)
  assert.equal(s.items().find((i) => i.id === t.id)!.note, 'n')
})

test('blocks progress until dependencies are done and guards reopening', () => {
  const { w } = base()
  const a = task(w.id, 'A')
  const b = task(w.id, 'B', 'todo', '나', [a.id, a.id])
  assert.deepEqual(b.dependsOn, [a.id])
  fails(() => edit(b, { status: 'doing' }), /선행 작업을 먼저 완료/)
  assert.deepEqual(s.resume().unfinished.find((i) => i.id === b.id)!.blockedBy, [a.id])
  const c = task(w.id, 'C', 'candidate')
  fails(() => edit(b, { dependsOn: [a.id, c.id] }), /확정된 작업만/)
  const a2 = edit(a, { status: 'done' })
  edit(b, { status: 'doing' })
  assert.deepEqual(s.resume().unfinished.find((i) => i.id === b.id)!.blockedBy, [])
  fails(() => edit(a2, { status: 'todo' }), /먼저 중지/)
  fails(() => task(a2.id, 'Late'), /완료된 상위 작업/)
})

test('waiting for external verification stays unfinished and keeps downstream work blocked', () => {
  const { w } = base()
  const parent = task(w.id, 'Lookup', 'doing')
  task(parent.id, 'Implementation', 'done')
  const validation = task(parent.id, 'Validate data', 'paused')
  const next = task(w.id, 'Next', 'todo', '나', [validation.id])
  const before = s.resume(w.id).progress
  const waiting = edit(validation, { status: 'awaiting_verification' }, 'Codex')
  const resume = s.resume(w.id)
  assert.deepEqual(resume.progress, before)
  assert.deepEqual(resume.progress, { done: 1, total: 3, percent: 33 })
  assert.equal(resume.unfinished.find((i) => i.id === waiting.id)?.status, 'awaiting_verification')
  assert.deepEqual(resume.unfinished.find((i) => i.id === next.id)?.blockedBy, [waiting.id])
  fails(() => edit(parent, { status: 'done' }), /하위 작업을 먼저 완료/)
  fails(() => edit(next, { status: 'doing' }), /선행 작업을 먼저 완료/)
  edit(waiting, { status: 'done' })
  assert.equal(edit(next, { status: 'doing' }).status, 'doing')
})

test('rejects dependency cycles, parent-child cycles and cross-work links', () => {
  const { p, w } = base()
  const a = task(w.id, 'A')
  const b = task(w.id, 'B', 'todo', '나', [a.id])
  fails(() => edit(a, { dependsOn: [a.id] }), /순환/)
  fails(() => edit(a, { dependsOn: [b.id] }), /순환/)
  fails(() => task(a.id, 'New', 'todo', '나', [a.id]), /순환/)
  fails(() => task(a.id, 'New', 'todo', '나', [b.id]), /순환/)
  const child = task(a.id, 'Child')
  fails(() => edit(child, { dependsOn: [a.id] }), /순환/)
  fails(() => edit(child, { dependsOn: [b.id] }), /순환/)
  assert.deepEqual(edit(a, { dependsOn: [child.id] }).dependsOn, [child.id])
  const w2 = s.save({ kind: 'work', title: 'W2', parentId: p.id }, '나')
  fails(() => task(w2.id, 'X', 'todo', '나', [b.id]), /같은 일감/)
})

test('restores discarded items through candidate and requires confirmation for confirmed tasks', () => {
  const { w } = base()
  const d = edit(task(w.id, 'Maybe', 'candidate'), { status: 'discarded' })
  fails(() => edit(d, { status: 'todo' }), /후보로 복원/)
  fails(() => task(d.id, 'Sub'), /상위 작업을 먼저 확정/)
  assert.equal(s.resume().unfinished.length, 0)
  const t = edit(edit(d, { status: 'candidate' }), { status: 'todo' })
  fails(() => edit(t, { status: 'discarded' }), /명시적인 확인/)
  fails(() => edit(t, { status: 'candidate' }), /이미 확정된/)
  edit(task(w.id, 'Gone', 'candidate'), { status: 'discarded' })
  assert.ok(task(w.id, 'gone').id)
})

test('explicit discard preserves the record, updates progress and permits candidate restoration', () => {
  const { w } = base()
  task(w.id, 'Keep')
  for (const status of ['todo', 'doing', 'paused', 'awaiting_verification'] as const) {
    const t = edit(task(w.id, status, status), { note: 'keep me', links: ['https://example.org'] })
    fails(() => edit(t, { status: 'discarded' }, 'Codex'), /명시적인 결정/)
    fails(() => edit(t, { status: 'discarded', note: '' }, '나', true), /따로 처리/)
    assert.equal(s.resume(w.id).progress.total, 2)
    const gone = edit(t, { status: 'discarded' }, '나', true)
    assert.equal(gone.status, 'discarded')
    assert.equal(gone.version, t.version + 1)
    assert.equal(s.resume(w.id).progress.total, 1)
    assert.equal(s.changes(t.id)[0].before.status, status)
    fails(() => edit(gone, { status: 'todo' }), /후보로 복원/)
    const restored = edit(gone, { status: 'candidate' })
    assert.equal(restored.note, t.note)
    assert.deepEqual(restored.links, t.links)
  }
})

test('confirmed discard protects children, completed tasks and both directions of dependencies', () => {
  const { w } = base()
  const parent = task(w.id, 'Parent')
  const idea = task(parent.id, 'Child', 'candidate')
  const a = task(w.id, 'A')
  const b = task(w.id, 'B', 'todo', '나', [a.id])
  const done = task(w.id, 'Done', 'done')
  for (const t of [parent, a, b, done]) {
    fails(() => edit(t, { status: 'discarded' }, 'Codex', true), /미완료 작업만/)
    assert.deepEqual(
      s.items().find((i) => i.id === t.id),
      t,
    )
  }
  fails(() => edit(b, { status: 'discarded', dependsOn: [] }, '나', true), /미완료 작업만/)
  edit(idea, { status: 'discarded' })
  fails(() => edit(parent, { status: 'discarded' }, '나', true), /미완료 작업만/)
  fails(() => task(w.id, 'Invalid', 'discarded'), /폐기 상태/)
  const independent = task(w.id, 'Independent')
  task(w.id, 'Potential dependent', 'candidate', '나', [independent.id])
  fails(() => edit(independent, { status: 'discarded' }, 'Claude', true), /미완료 작업만/)
})

test('resume scopes the handoff to the focused subtree', () => {
  const { p, w } = base()
  const w2 = s.save({ kind: 'work', title: 'W2', parentId: p.id }, '나')
  const first = task(w.id, 'T1')
  const open = task(w.id, 'T2')
  edit(first, { status: 'done' })
  const idea = task(w.id, 'Idea', 'candidate')
  task(w2.id, 'Elsewhere')
  const r = s.resume(w.id)
  assert.deepEqual(
    r.path.map((i) => i.title),
    ['P', 'W'],
  )
  assert.deepEqual(r.progress, { total: 2, done: 1, percent: 50 })
  assert.deepEqual(
    r.unfinished.map((i) => i.id),
    [open.id, idea.id],
  )
  assert.deepEqual(r.containers, [
    { id: w.id, title: 'W', parentId: p.id, kind: 'work', sortOrder: w.sortOrder },
  ])
  assert.equal(s.resume().unfinished.length, 3)
  fails(() => s.resume(999), /찾을 수 없습니다/, 404)
})

test('records history per change, skips no-ops and rolls back failures', () => {
  const { w } = base()
  const c = task(w.id, 'Idea', 'candidate', 'Claude')
  const t = edit(c, { status: 'todo' })
  assert.equal(edit(t, { title: 'Idea' }).version, t.version)
  fails(() => edit(c, { note: 'stale' }), /다른 사용자/, 409)
  const h = s.changes(c.id)
  assert.equal(h.length, 2)
  assert.deepEqual(
    h.map((x) => x.actor),
    ['나', 'Claude'],
  )
  assert.deepEqual(h[0].before, { status: 'candidate' })
  assert.deepEqual(h[0].after, { status: 'todo' })
  assert.deepEqual(h[1].before, {})
  assert.equal(h[1].after.title, 'Idea')
  const snap = s.snapshot()
  assert.equal(snap.revision, h[0].seq)
  assert.equal(snap.changes.length, 4)
})

test('deep subtask and old open work remain discoverable after a week', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 4, 1) })
  const { w } = base()
  let parent = w
  for (let i = 0; i < 60; i++) parent = task(parent.id, 'nested')
  t.mock.timers.tick(8 * 24 * 60 * 60 * 1000)
  const handoff = s.resume(parent.id)
  assert.equal(handoff.path.length, 62)
  assert.equal(handoff.unfinished[0].stale, true)
  assert.equal(s.resume(w.id).progress.total, 1)
  edit(parent, { note: 'recent' })
  assert.equal(s.resume(parent.id).unfinished[0].stale, false)
})

test('closing an epic explicitly preserves paused work, proposals, dependencies and nested notes', () => {
  const { p, w } = base()
  const t = task(w.id, 'parent')
  const prior = task(t.id, 'prior')
  const left = task(t.id, 'sub', 'paused', '나', [prior.id])
  const idea = task(w.id, 'proposal', 'candidate', 'Claude')
  const other = s.save({ kind: 'work', parentId: p.id, title: 'Other' }, '나')
  const active = task(other.id, 'other')
  fails(() => edit(w, { status: 'done' }, 'Claude'), /명시적인 결정/)
  const archived = edit(w, { status: 'done' }, 'Claude', true)
  assert.equal(archived.completedVia, 'manual')
  assert.deepEqual(
    s.resume().unfinished.map((i) => i.id),
    [active.id],
  )
  assert.deepEqual(s.resume(p.id).progress, { done: 0, total: 1, percent: 0 })
  assert.equal(s.resume(left.id).archivedWorkId, w.id)
  assert.equal(s.resume(w.id).unfinished.length, 4)
  fails(() => edit(left, { note: 'overwrite' }), /다시 열어/, 409)
  fails(() => task(t.id, 'new', 'candidate'), /다시 열어/, 409)
  fails(() => edit(idea, { status: 'discarded' }), /다시 열어/, 409)
  fails(() => edit(archived, { status: 'todo' }, 'Codex'), /명시적인 결정/)
  const restored = edit(archived, { status: 'todo' }, 'Codex', true)
  assert.equal(restored.completedVia, undefined)
  assert.deepEqual(
    s.items().find((i) => i.id === left.id),
    left,
  )
  assert.deepEqual(
    s.items().find((i) => i.id === idea.id),
    idea,
  )
  assert.equal(s.resume().unfinished.length, 5)
  assert.deepEqual(
    s.changes(w.id).map((c) => c.after.status),
    ['todo', 'done', 'todo'],
  )
})

test('automatic completion checks every depth and unresolved proposals, then fires once', () => {
  const { w } = base()
  const parent = task(w.id, 'A')
  const child = task(parent.id, 'B')
  const idea = task(child.id, 'C', 'candidate')
  edit(child, { status: 'done' })
  edit(parent, { status: 'done' })
  assert.equal(s.resume().progress.percent, 100)
  assert.equal(s.items().find((i) => i.id === w.id)?.status, 'todo')
  edit(idea, { status: 'discarded' }, 'Codex', true)
  const work = s.items().find((i) => i.id === w.id)!
  assert.equal(work.completedVia, 'automatic')
  assert.equal(work.updatedBy, 'Codex')
  assert.equal(work.version, 2)
  assert.equal(s.changes(w.id).length, 2)
  assert.equal(s.resume().progress.total, 0)
  fails(() => edit(w, { status: 'done' }), /다른 사용자/, 409)
  const reopened = edit(work, { status: 'todo' })
  edit(reopened, { note: 'Back to work' })
  assert.equal(s.resume().progress.total, 1)
  task(w.id, 'next')
})
test('empty epics do not self-complete and explicit project completion is invalid', () => {
  const { w, p } = base()
  edit(task(w.id, 'just an idea', 'candidate'), { status: 'discarded' })
  assert.equal(s.items()[1].status, 'todo')
  fails(() => edit(p, { status: 'done' }), /작업에만/)
  assert.equal(edit(w, { status: 'done' }).completedVia, 'manual')
})
test('a failed automatic archive rolls back both task and history', () => {
  const { w } = base()
  const t = task(w.id, 'last')
  const before = s.snapshot()
  s.db.exec(
    'CREATE TRIGGER refuse_epic BEFORE UPDATE ON items WHEN OLD.id=' +
      w.id +
      " BEGIN SELECT RAISE(ABORT,'stop'); END",
  )
  assert.throws(() => edit(t, { status: 'done' }), /stop/)
  assert.deepEqual(s.snapshot(), before)
})

const group = (parentId: number, title: string, sortOrder?: number) =>
  s.save({ kind: 'group', parentId, title, ...(sortOrder !== undefined ? { sortOrder } : {}) }, 'Claude')

test('moving a subtree edits only its root and records both placement fields', () => {
  const { w } = base()
  const a = group(w.id, 'Development')
  const first = task(a.id, 'First')
  const parent = s.save(
    {
      kind: 'task',
      title: 'Feature',
      parentId: a.id,
      status: 'paused',
      note: 'very important',
      links: ['https://example.org'],
      dependsOn: [first.id],
      assignee: 'Codex',
    },
    '나',
  )
  const child = task(parent.id, 'Child')
  const grandchild = task(child.id, 'Idea', 'candidate')
  const after = task(w.id, 'Another', 'todo', '나', [child.id])
  const b = group(w.id, 'QA')
  const old = s.snapshot()
  const moved = edit(parent, { parentId: b.id, sortOrder: 0 }, 'Codex')
  assert.deepEqual(moved, {
    ...parent,
    parentId: b.id,
    sortOrder: 0,
    version: 2,
    updatedBy: 'Codex',
    updatedAt: moved.updatedAt,
  })
  assert.deepEqual(
    s.items().filter((i) => i.id !== moved.id),
    old.items.filter((i) => i.id !== moved.id),
  )
  assert.deepEqual(s.changes().slice(1), old.changes)
  assert.deepEqual(s.changes()[0].before, { parentId: a.id, sortOrder: parent.sortOrder })
  assert.deepEqual(s.changes()[0].after, { parentId: b.id, sortOrder: 0 })
  assert.deepEqual(
    s.resume(grandchild.id).path.map((i) => i.id),
    [1, w.id, b.id, moved.id, child.id, grandchild.id],
  )
  assert.deepEqual(s.resume(after.id).unfinished[0].dependsOn, [child.id])
  fails(() => edit(parent, { parentId: a.id }), /다른 사용자/, 409)
  const nested = edit(b, { parentId: a.id })
  assert.deepEqual(
    indexTree(s.items())
      .under(a.id)
      .map((i) => i.id),
    [first.id, nested.id],
  )
  assert.deepEqual(s.resume(a.id).progress, { done: 0, total: 2, percent: 0 })
})

test('moves cannot introduce cycles, invalid parents, duplicate names or broken cross-epic links', () => {
  const { p, w } = base()
  const w2 = s.save({ kind: 'work', parentId: p.id, title: 'Other' }, '나')
  const a = group(w.id, 'A')
  const b = group(a.id, 'B')
  const t = task(b.id, 'Top')
  const bottom = task(t.id, 'Bottom')
  const target = task(w.id, 'Target', 'todo', '나', [bottom.id])
  const blocked = task(w.id, 'Blocked', 'todo', '나', [target.id])
  const alt = group(w.id, 'Alt')
  task(alt.id, 'TOP')
  const candidate = task(w.id, 'Maybe', 'candidate')
  const before = s.snapshot()
  fails(() => edit(t, { parentId: t.id }), /순환/)
  fails(() => edit(a, { parentId: b.id }), /순환/)
  fails(() => edit(t, { parentId: bottom.id }), /순환/)
  fails(() => edit(target, { parentId: bottom.id }), /순환/)
  fails(() => edit(blocked, { parentId: bottom.id }), /순환/)
  fails(() => edit(a, { parentId: w2.id }), /같은 일감/)
  fails(() => edit(blocked, { parentId: w2.id }), /같은 일감/)
  fails(() => edit(t, { parentId: alt.id }), /동일한 이름/, 409)
  fails(() => edit(t, { parentId: candidate.id }), /상위 작업을 먼저 확정/)
  for (const parentId of [p.id, null, 5000]) fails(() => edit(t, { parentId }), /프로젝트 아래/)
  fails(() => edit(b, { assignee: 'Claude' }), /작업에만/)
  fails(() => edit(b, { status: 'done' }), /작업에만/)
  assert.throws(() => edit(b, { sortOrder: -1 }))
  assert.throws(() => edit(t, { sortOrder: 1.2 }))
  assert.deepEqual(s.snapshot(), before)
  edit(w2, { status: 'done' })
  fails(() => edit(alt, { parentId: w2.id }), /다시 열어/, 409)
  const archived = edit(w, { status: 'done' })
  fails(() => edit(alt, { parentId: w.id }), /다시 열어/, 409)
  assert.equal(s.resume(alt.id).archivedWorkId, archived.id)
})

test('an entire group with internal dependencies can move between active epics', () => {
  const { w, p } = base()
  const w2 = s.save({ kind: 'work', parentId: p.id, title: 'Other' }, '나')
  const g = group(w.id, 'Release')
  const a = task(g.id, 'Package')
  const b = task(g.id, 'Deploy', 'todo', '나', [a.id])
  const earlier = task(w2.id, 'Preparation')
  const result = edit(g, { parentId: w2.id })
  assert.ok(result.sortOrder > earlier.sortOrder)
  assert.deepEqual(s.resume(b.id).unfinished[0].blockedBy, [a.id])
  assert.equal(s.resume(w.id).progress.total, 0)
  assert.equal(s.resume(w2.id).progress.total, 3)
  assert.equal(s.resume(b.id).path[1].id, w2.id)
})

test('only confirmed leaves count, including a task with only proposals or discarded children', () => {
  const { w } = base()
  group(w.id, 'Empty')
  const g = group(group(w.id, 'Release').id, 'QA')
  const top = task(g.id, 'Parent')
  const branch = task(top.id, 'Branch')
  const done = task(branch.id, 'Test')
  const other = task(top.id, 'Other')
  const idea = task(other.id, 'Consider', 'candidate')
  const removed = task(other.id, 'Removed', 'candidate')
  edit(removed, { status: 'discarded' })
  edit(done, { status: 'done' })
  for (const id of [undefined, w.id, g.id, top.id])
    assert.deepEqual(s.resume(id).progress, { total: 2, done: 1, percent: 50 })
  assert.deepEqual(s.resume(branch.id).progress, { total: 1, done: 1, percent: 100 })
  assert.equal(s.resume(idea.id).progress.total, 0)
  const confirmed = edit(idea, { status: 'todo' })
  assert.equal(s.resume(w.id).progress.total, 2)
  edit(confirmed, { status: 'done' })
  assert.equal(s.resume(w.id).progress.percent, 100)
  assert.equal(s.items().find((i) => i.id === w.id)?.status, 'todo')
  edit(other, { status: 'done' })
  edit(branch, { status: 'done' })
  edit(top, { status: 'done' })
  assert.equal(s.items().find((i) => i.id === w.id)?.completedVia, 'automatic')
  assert.deepEqual(s.resume(w.id).progress, { total: 2, done: 2, percent: 100 })
})

test('legacy rows use ID order on read without migration and preserve deterministic ties', () => {
  const { w } = base()
  const a = task(w.id, 'A'),
    b = task(w.id, 'B')
  s.db.exec("UPDATE items SET body=json_remove(body,'$.sortOrder')")
  assert.deepEqual(
    indexTree(s.items())
      .under(w.id)
      .map((i) => i.sortOrder),
    [a.id * 10, b.id * 10],
  )
  assert.equal(
    s.db.prepare("SELECT count(*) AS n FROM items WHERE json_extract(body,'$.sortOrder') IS NOT NULL").get()
      ?.n,
    0,
  )
  const first = group(w.id, 'Release', 0)
  edit(b, { sortOrder: 0 })
  assert.deepEqual(
    indexTree(s.items())
      .under(w.id)
      .map((i) => i.id),
    [b.id, first.id, a.id],
  )
  assert.equal(s.changes(b.id)[0].before.sortOrder, b.id * 10)
  assert.equal(s.changes(b.id)[0].after.sortOrder, 0)
})
