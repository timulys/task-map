export const visibleStates = [
  'todo',
  'doing',
  'awaiting_verification',
  'paused',
  'done',
  'candidate',
] as const
export const states = [...visibleStates, 'discarded'] as const
export type Status = (typeof states)[number]
export const actors = ['나', 'Claude', 'Codex'] as const
export type Actor = (typeof actors)[number]
export const kinds = ['project', 'work', 'group', 'task'] as const
export type Kind = (typeof kinds)[number]

export const stateLabel = {
  candidate: '후보',
  todo: '할 일',
  doing: '진행 중',
  awaiting_verification: '검증 대기',
  paused: '보류',
  done: '완료',
  discarded: '폐기',
}
export const kindLabel = { project: '프로젝트', work: '일감', group: '그룹', task: '작업' }
export interface Item {
  id: number
  parentId: number | null
  sortOrder: number
  kind: Kind
  title: string
  note: string
  links: string[]
  status: Status
  assignee: Actor | null
  dependsOn: number[]
  completedVia?: 'manual' | 'automatic'
  version: number
  updatedBy: Actor
  createdAt: string
  updatedAt: string
}
export interface Change {
  seq: number
  itemId: number
  actor: Actor
  at: string
  before: Partial<Item>
  after: Partial<Item>
}
export interface Snapshot {
  items: Item[]
  changes: Change[]
  revision: number
  lastSeen: Partial<Record<Actor, string>>
}
export function canContain(parent: Kind, child: Kind) {
  if (parent === 'project') return child === 'work'
  return child === 'task' || (child === 'group' && parent !== 'task')
}
const siblingOrder = (a: Item, b: Item) => a.sortOrder - b.sortOrder || a.id - b.id
export type Tree = ReturnType<typeof indexTree>
export function indexTree(items: Item[]) {
  const byId = new Map(items.map((item) => [item.id, item]))
  const children = new Map<number | null, Item[]>()
  for (const item of items) {
    if (!children.has(item.parentId)) children.set(item.parentId, [])
    children.get(item.parentId)!.push(item)
  }
  for (const siblings of children.values()) siblings.sort(siblingOrder)
  const under = (id: number | null) => children.get(id) ?? []
  function lineage(item: Item) {
    const path = [item]
    let current = item
    while (current.parentId && byId.has(current.parentId)) {
      current = byId.get(current.parentId)!
      path.push(current)
    }
    return path.reverse()
  }
  function descendants(id: number | null) {
    const result = [...under(id)]
    for (let i = 0; i < result.length; i++) result.push(...under(result[i].id))
    return result
  }
  const blockedBy = (item: Item) => item.dependsOn.filter((id) => byId.get(id)?.status !== 'done')
  // Completed work items keep their full subtree in the same history.
  const completedWorks = items
    .filter((i) => i.kind === 'work' && i.status === 'done')
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || b.id - a.id)
  const archived = new Map<number, Item>()
  for (const work of completedWorks) {
    archived.set(work.id, work)
    for (const child of descendants(work.id)) archived.set(child.id, work)
  }
  const active = items.filter((i) => !archived.has(i.id))
  return { byId, under, lineage, descendants, blockedBy, archived, completedWorks, active }
}
export const committed = (i: Item) => i.kind === 'task' && !['candidate', 'discarded'].includes(i.status)

export function canDiscardConfirmed(item: Item, tree: Tree) {
  return (
    committed(item) &&
    item.status !== 'done' &&
    !tree.archived.has(item.id) &&
    tree.under(item.id).length === 0 &&
    item.dependsOn.length === 0 &&
    !Array.from(tree.byId.values()).some((other) => other.dependsOn.includes(item.id))
  )
}

// Fold from the leaves up, even when a parent was created after a child.
// Only a confirmed task with no confirmed descendants contributes its own status.
export function rollup(items: Item[]) {
  const counts = new Map(items.map((i) => [i.id, 0]))
  const scores = new Map(items.map((i) => [i.id, { done: 0, total: 0, percent: 0 }]))
  const byId = new Map(items.map((i) => [i.id, i]))
  for (const { parentId } of items) {
    if (parentId && counts.has(parentId)) counts.set(parentId, counts.get(parentId)! + 1)
  }
  const queue = items.filter((i) => !counts.get(i.id))
  const overall = { done: 0, total: 0, percent: 0 }
  const percent = (s: typeof overall) => (s.total ? Math.round((s.done * 100) / s.total) : 0)
  for (const item of queue) {
    const score = scores.get(item.id)!
    if (!score.total && committed(item)) {
      score.total = 1
      score.done = Number(item.status === 'done')
    }
    score.percent = percent(score)
    const parent = item.parentId && byId.get(item.parentId)
    const target = parent ? scores.get(parent.id)! : overall
    target.total += score.total
    target.done += score.done
    if (parent) {
      const remaining = counts.get(parent.id)! - 1
      counts.set(parent.id, remaining)
      if (!remaining) queue.push(parent)
    }
  }
  overall.percent = percent(overall)
  return { scores, overall }
}
export function progress(items: Item[]) {
  return rollup(items).overall
}
export function isStale(i: Item) {
  return committed(i) && i.status !== 'done' && Date.now() - Date.parse(i.updatedAt) >= 7 * 86400000
}
