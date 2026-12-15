import { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import {
  actors,
  kinds,
  canContain,
  canDiscardConfirmed,
  states,
  indexTree,
  isStale,
  committed,
  progress,
  type Actor,
  type Change,
  type Item,
} from '../../packages/shared/model'

export class Problem extends Error {
  constructor(
    message: string,
    public code = 400,
  ) {
    super(message)
  }
}
export const idField = z.number().int().positive().max(Number.MAX_SAFE_INTEGER)
const title = z.string().trim().min(1).max(160)
const fields = {
  parentId: idField.nullable(),
  sortOrder: z.number().int().nonnegative(),
  title,
  note: z.string().trim().max(12000),
  links: z.array(z.url({ protocol: /^https?$/ }).max(2048)).max(20),
  assignee: z.enum(actors).nullable(),
  status: z.enum(states),
  dependsOn: z.array(idField).max(100),
}
export const newItem = z
  .strictObject({
    ...fields,
    kind: z.enum(kinds),
  })
  .partial({
    sortOrder: true,
    parentId: true,
    note: true,
    links: true,
    assignee: true,
    status: true,
    dependsOn: true,
  })
export const editItem = z.strictObject({
  ...z.object(fields).partial().shape,
  id: idField,
  version: idField,
})
export type NewItem = z.infer<typeof newItem>
export type EditItem = z.infer<typeof editItem>
const norm = (s: string) => s.normalize('NFKC').replace(/\s+/g, '').toLowerCase()

// Validate the proposed tree, including incoming links to a moving subtree.
// Both containment (a parent waits for its children) and prerequisites are edges.
function validateRelations(items: Item[]) {
  const tree = indexTree(items)
  const workOf = new Map<number, number>()
  for (const work of items) {
    if (work.kind === 'work') {
      for (const child of tree.descendants(work.id)) workOf.set(child.id, work.id)
    }
  }
  const remaining = new Map(items.map((i) => [i.id, 0]))
  const edges = new Map<number, number[]>()
  for (const item of items) {
    for (const id of item.dependsOn) {
      const ref = tree.byId.get(id)
      if (!ref || !committed(ref) || workOf.get(id) !== workOf.get(item.id))
        throw new Problem('같은 일감의 확정된 작업만 선행 작업으로 지정할 수 있습니다.')
    }
    const targets = [...item.dependsOn, ...tree.under(item.id).map((c) => c.id)]
    edges.set(item.id, targets)
    for (const id of targets) remaining.set(id, remaining.get(id)! + 1)
  }
  const queue = items.filter((i) => !remaining.get(i.id)).map((i) => i.id)
  for (const id of queue) {
    for (const target of edges.get(id)!) {
      const count = remaining.get(target)! - 1
      remaining.set(target, count)
      if (!count) queue.push(target)
    }
  }
  if (queue.length !== items.length) throw new Problem('소속과 선행 작업이 순환합니다.')
}

export class Store {
  db: DatabaseSync
  constructor(file: string) {
    this.db = new DatabaseSync(file)
    this.db.exec(`
      PRAGMA busy_timeout=4000;
      PRAGMA journal_mode=WAL;
      CREATE TABLE IF NOT EXISTS items (
        id INTEGER PRIMARY KEY, parentId INTEGER REFERENCES items(id),
        body TEXT NOT NULL CHECK(json_valid(body))
      );
      CREATE TABLE IF NOT EXISTS changes (
        seq INTEGER PRIMARY KEY, itemId INTEGER NOT NULL REFERENCES items(id),
        actor TEXT NOT NULL, at TEXT NOT NULL, previous TEXT NOT NULL, current TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS by_item ON changes(itemId,seq);`)
  }
  items(): Item[] {
    return this.db
      .prepare('SELECT * FROM items ORDER BY id')
      .all()
      .map((r) => ({
        id: r.id,
        parentId: r.parentId,
        // Legacy rows retain their original ID order without a migration.
        sortOrder: Number(r.id) * 10,
        ...JSON.parse(String(r.body)),
      }))
  }
  changes(itemId?: number, before = Number.MAX_SAFE_INTEGER, limit = 100): Change[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM changes WHERE seq < ? AND (? IS NULL OR itemId = ?)
      ORDER BY seq DESC LIMIT ?`,
      )
      .all(before, itemId ?? null, itemId ?? null, limit)
    return rows.map((r) => ({
      seq: Number(r.seq),
      itemId: Number(r.itemId),
      actor: r.actor as Actor,
      at: String(r.at),
      before: JSON.parse(String(r.previous)),
      after: JSON.parse(String(r.current)),
    }))
  }
  snapshot() {
    const changes = this.changes()
    return { items: this.items(), changes, revision: changes[0]?.seq ?? 0 }
  }
  // All clients share this transaction, including the version check and the history record.
  save(input: NewItem | EditItem, actor: Actor, confirmed = false) {
    const data = 'id' in input ? editItem.parse(input) : newItem.parse(input)
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const tree = indexTree(this.items())
      let prev: Item | undefined
      const now = new Date().toISOString()
      let item: Item
      if ('id' in data) {
        prev = tree.byId.get(data.id)
        if (!prev) throw new Problem('항목을 찾을 수 없습니다.', 404)
        if (prev.version !== data.version)
          throw new Problem('다른 사용자가 수정했습니다. 최신 내용을 확인한 뒤 다시 저장해 주세요.', 409)
        item = { ...prev, ...data, version: prev.version + 1, updatedAt: now, updatedBy: actor }
      } else {
        item = {
          id: 0,
          parentId: null,
          sortOrder: 0,
          note: '',
          links: [],
          assignee: null,
          dependsOn: [],
          status: data.kind === 'task' ? 'candidate' : 'todo',
          ...data,
          version: 1,
          createdAt: now,
          updatedAt: now,
          updatedBy: actor,
        }
      }
      const { id, parentId, kind, status, dependsOn } = item
      const parent = parentId ? tree.byId.get(parentId) : null
      const moved = prev && prev.parentId !== parentId
      if (moved && kind !== 'group' && kind !== 'task')
        throw new Problem('작업과 그룹만 소속을 변경할 수 있습니다.')
      if (moved && parent && tree.lineage(parent).some((i) => i.id === id))
        throw new Problem('자기 자신이나 하위 항목으로 이동하면 소속이 순환합니다.')
      if (kind === 'project' ? parentId !== null : !parent || !canContain(parent.kind, kind))
        throw new Problem(
          '프로젝트 아래에 일감을, 일감이나 그룹 아래에 그룹과 작업을, 확정된 작업 아래에 하위 작업을 추가해 주세요.',
        )
      if ((!prev || moved) && data.sortOrder === undefined) {
        const last = tree.under(parentId).at(-1)?.sortOrder ?? 0
        item.sortOrder = Math.min(Number.MAX_SAFE_INTEGER, last + 10)
      }
      if (
        kind !== 'task' &&
        ((status !== 'todo' && !(kind === 'work' && prev && status === 'done')) ||
          dependsOn.length ||
          item.assignee)
      )
        throw new Problem(
          '에픽에는 완료와 다시 열기만 가능합니다. 담당자와 선행 작업은 작업에만 지정할 수 있습니다.',
        )
      const archived = tree.archived.get(id) ?? (parentId ? tree.archived.get(parentId) : undefined)
      if (archived && !(kind === 'work' && status === 'todo')) {
        throw new Problem('활동 기록에서 완료한 에픽을 먼저 다시 열어 주세요.', 409)
      }
      if (kind === 'work' && prev && status !== prev.status) {
        if (actor !== '나' && !confirmed)
          throw new Problem('에픽 완료와 다시 열기는 사용자의 명시적인 결정이 필요합니다.')
        if (status === 'done') item.completedVia = 'manual'
        else delete item.completedVia
      }
      if (parent && ['discarded', 'candidate'].includes(parent.status))
        throw new Problem('상위 작업을 먼저 확정해 주세요.')
      if (parent && parent.status === 'done' && !['done', 'discarded', 'candidate'].includes(status))
        throw new Problem('완료된 상위 작업을 먼저 다시 열어 주세요.')
      if (
        actor !== '나' &&
        kind === 'task' &&
        !confirmed &&
        ((!prev && status !== 'candidate') ||
          (prev?.status === 'candidate' && status !== 'candidate') ||
          (status === 'discarded' && prev?.status !== 'discarded'))
      )
        throw new Problem('후보 확정 또는 폐기에는 사용자의 명시적인 결정이 필요합니다.')
      if (status === 'discarded' && prev?.status !== 'candidate' && prev?.status !== 'discarded') {
        if (!prev) throw new Problem('폐기 상태로 작업을 만들 수 없습니다.')
        if (!confirmed) throw new Problem('확정 작업을 폐기하려면 명시적인 확인이 필요합니다.')
        // Check the saved relationships so a combined edit cannot unlink and discard in one step.
        if (!canDiscardConfirmed(prev, tree))
          throw new Problem('하위 항목과 선행 및 후속 관계가 없는 미완료 작업만 폐기할 수 있습니다.')
        if (Object.keys(data).some((key) => !['id', 'version', 'status'].includes(key)))
          throw new Problem('작업 폐기와 다른 변경은 따로 처리해 주세요.')
      }
      if (prev?.status === 'discarded' && status !== 'candidate')
        throw new Problem('먼저 후보로 복원해 주세요.')
      if (prev && committed(prev) && status === 'candidate') throw new Problem('이미 확정된 작업입니다.')
      const same = tree
        .under(parentId)
        .find((i) => i.id !== id && i.status !== 'discarded' && norm(i.title) === norm(item.title))
      if (same && status !== 'discarded')
        throw new Problem(`같은 위치에 동일한 이름이 있습니다. #${same.id} ${same.title}`, 409)
      item.links = Array.from(new Set(item.links))
      item.dependsOn = Array.from(new Set(dependsOn))
      const workId = parent && tree.lineage(parent)[1]?.id
      if (moved || item.dependsOn.length) {
        const proposed = new Map(tree.byId)
        proposed.set(id, item)
        validateRelations([...proposed.values()])
      }
      if (['doing', 'done'].includes(status) && tree.blockedBy(item).length)
        throw new Problem('선행 작업을 먼저 완료해 주세요.')
      if (
        kind === 'task' &&
        status === 'done' &&
        tree.under(id).some((i) => committed(i) && i.status !== 'done')
      )
        throw new Problem('하위 작업을 먼저 완료해 주세요.')
      if (
        prev?.status === 'done' &&
        status !== 'done' &&
        [...tree.byId.values()].some((i) => i.dependsOn.includes(id) && ['doing', 'done'].includes(i.status))
      )
        throw new Problem('이 작업을 선행 조건으로 둔 작업을 먼저 중지해 주세요.')
      const before: Record<string, unknown> = {},
        after: Record<string, unknown> = {}
      for (const key of Object.keys(fields) as (keyof typeof fields)[]) {
        if (JSON.stringify(item[key]) === JSON.stringify(prev?.[key])) continue
        if (prev) before[key] = prev[key]
        after[key] = item[key]
      }
      if (!Object.keys(after).length && prev) {
        this.db.exec('COMMIT')
        return prev
      }
      this.persist(item, before, after)
      // Only a task transition can auto-close a work item. A reopened work item
      // must not immediately close again on a note change or a page refresh.
      if (
        workId &&
        kind === 'task' &&
        prev?.status !== status &&
        (status === 'done' || status === 'discarded')
      ) {
        const work = tree.byId.get(workId)!
        const tasks = tree.descendants(workId).filter((t) => t.kind === 'task' && t.id !== item.id)
        tasks.push(item)
        if (
          tasks.some((t) => t.status === 'done') &&
          tasks.every((t) => t.status === 'done' || t.status === 'discarded')
        ) {
          this.persist(
            {
              ...work,
              status: 'done',
              completedVia: 'automatic',
              version: work.version + 1,
              updatedAt: now,
              updatedBy: actor,
            },
            { status: work.status },
            { status: 'done' },
          )
        }
      }
      this.db.exec('COMMIT')
      return item
    } catch (e) {
      this.db.exec('ROLLBACK')
      throw e
    }
  }
  private persist(item: Item, before: Record<string, unknown>, after: Record<string, unknown>) {
    const { id, parentId, updatedAt: now, updatedBy: actor } = item
    const { id: _id, parentId: _parent, ...body } = item
    if (id)
      this.db
        .prepare('UPDATE items SET parentId=?, body=? WHERE id=?')
        .run(parentId, JSON.stringify(body), id)
    else
      item.id = Number(
        this.db.prepare('INSERT INTO items(parentId,body) VALUES(?,?)').run(parentId, JSON.stringify(body))
          .lastInsertRowid,
      )
    this.db
      .prepare('INSERT INTO changes(itemId,actor,at,previous,current) VALUES(?,?,?,?,?)')
      .run(item.id, actor, now, JSON.stringify(before), JSON.stringify(after))
  }
  resume(id?: number) {
    const items = this.items()
    const tree = indexTree(items)
    const focus = id ? tree.byId.get(id) : undefined
    if (id && !focus) throw new Problem('항목을 찾을 수 없습니다.', 404)
    const archivedWork = focus && tree.archived.get(focus.id)
    const scope = (focus ? [focus, ...tree.descendants(focus.id)] : tree.descendants(null)).filter(
      (i) => archivedWork || !tree.archived.has(i.id),
    )
    const tasks = scope.filter((i) => i.kind === 'task' && i.status !== 'discarded')
    const lastChanges = scope
      .filter((i) => i.status !== 'discarded')
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .slice(0, 5)
    return {
      ...(archivedWork && { archivedWorkId: archivedWork.id, archived: true }),
      path: focus ? tree.lineage(focus).map((i) => ({ id: i.id, title: i.title })) : [],
      progress: progress(scope),
      latest: lastChanges,
      unfinished: tasks
        .filter((i) => i.status !== 'done')
        .map((i) => ({
          id: i.id,
          parentId: i.parentId,
          sortOrder: i.sortOrder,
          dependsOn: i.dependsOn,
          title: i.title,
          status: i.status,
          version: i.version,
          assignee: i.assignee,
          blockedBy: tree.blockedBy(i),
          stale: isStale(i),
          note: i.note.slice(0, 350),
        })),
      containers: scope
        .filter((i) => i.kind !== 'task')
        .map(({ id, title, parentId, kind, sortOrder }) => ({ id, title, parentId, kind, sortOrder })),
    }
  }
}
