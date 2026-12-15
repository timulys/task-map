import { useState, useEffect } from 'react'
import { Check, Plus, ChevronRight, History, ShieldAlert } from 'lucide-react'
import {
  type Item,
  type Actor,
  type Change,
  type Status,
  type Snapshot,
  type Tree,
  committed,
  canContain,
  canDiscardConfirmed,
  actors,
  kindLabel,
  stateLabel,
  visibleStates,
  progress,
} from '../../packages/shared/model'
import { Badge, ChangeLog, Modal, Path, Person, request } from './ui'
import { isWebLink, type LinkMode, NoteField, readNote, RelatedLinks } from './Notes'

export type Edit = { item: Item } | { parent: Item | null; kind?: 'group' }
interface Props {
  edit: Edit
  state: Snapshot
  tree: Tree
  close: () => void
  saved: (i: Item, wasNew: boolean) => void
  onEdit: (e: Edit) => void
  locate: (i: Item) => void
  reopen: (i: Item) => void
}

export function Editor({ edit, state, tree, close, saved, onEdit, locate, reopen }: Props) {
  const existing = 'item' in edit ? edit.item : null
  const original = 'parent' in edit ? edit.parent : tree.byId.get(edit.item.parentId ?? 0)
  const kind =
    'item' in edit
      ? edit.item.kind
      : (edit.kind ?? (!original ? 'project' : original.kind === 'project' ? 'work' : 'task'))
  const movable = kind === 'task' || kind === 'group'
  const [parentId, setParentId] = useState(original?.id)
  const [order, setOrder] = useState(existing?.sortOrder?.toString() ?? '')
  const parent = parentId ? tree.byId.get(parentId) : undefined
  const current = existing && tree.byId.get(existing.id)
  const changed = !!current && existing?.version !== current.version
  const [title, setTitle] = useState(existing?.title ?? '')
  const [note, setNote] = useState(existing?.note ?? '')
  const [links, setLinks] = useState(existing?.links.join('\n') ?? '')
  const [linkMode, setLinkMode] = useState<LinkMode>('closed')
  const urls = links
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
  const { body, references, plans } = readNote(note)
  const [status, setStatus] = useState<Status>(existing?.status ?? 'todo')
  const [assignee, setAssignee] = useState<Actor | null>(existing?.assignee ?? null)
  const [deps, setDeps] = useState(existing?.dependsOn ?? [])
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const [changes, setChanges] = useState<Change[]>([])
  const [more, setMore] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const [work, setWork] = useState('')
  const [projectId, setProjectId] = useState<number | undefined>()
  const archive = tree.archived.get(existing?.id ?? parent?.id ?? 0)
  const locked = !!archive || existing?.status === 'discarded'
  const candidate = existing?.status === 'candidate'
  const workId = parent && tree.lineage(parent)[1]?.id
  const excluded = new Set(existing ? [existing.id, ...tree.descendants(existing.id).map((i) => i.id)] : [])
  const parents =
    movable && !locked
      ? tree
          .under(null)
          .flatMap((project) =>
            tree
              .descendants(project.id)
              .filter(
                (i) =>
                  canContain(i.kind, kind) &&
                  !excluded.has(i.id) &&
                  !tree.archived.has(i.id) &&
                  (i.id === original?.id || !['candidate', 'discarded', 'done'].includes(i.status)),
              ),
          )
      : []
  const siblings = parent
    ? tree.under(parent.id).filter((i) => i.id !== existing?.id && i.status !== 'discarded')
    : []
  const ancestors = new Set(parent ? tree.lineage(parent).map((i) => i.id) : [])
  // Keep selected links visible when previewing a move, even outside the new scope.
  const validDeps =
    workId && kind === 'task'
      ? [
          ...deps.map((id) => tree.byId.get(id)!).filter(Boolean),
          ...tree
            .descendants(workId)
            .filter(
              (i) => committed(i) && !deps.includes(i.id) && i.id !== existing?.id && !ancestors.has(i.id),
            ),
        ]
      : []
  const sub = existing
    ? tree
        .under(existing.id)
        .filter((i) => i.status !== 'discarded' && !(i.kind === 'work' && i.status === 'done'))
    : []
  useEffect(() => {
    if (!existing) return
    let active = true
    request<Change[]>('history?id=' + existing.id)
      .then((list) => {
        if (active) {
          setChanges(list)
          setMore(list.length === 100)
        }
      })
      .catch((e) => setErr(e.message))
    return () => {
      active = false
    }
  }, [existing, state.revision])
  async function submit(next = status) {
    if (busy || changed || archive) return
    const discardTask = existing && committed(existing) && next === 'discarded'
    if (
      discardTask &&
      !window.confirm(
        `#${existing.id} ${existing.title} 작업을 폐기할까요?\n저장하지 않은 수정은 반영되지 않습니다. 폐기한 작업은 후보함에서 복원할 수 있습니다.`,
      )
    )
      return
    setBusy(true)
    setErr('')
    try {
      if (discardTask) {
        const item = await request<Item>('items/' + existing.id, 'PATCH', {
          version: existing.version,
          status: 'discarded',
          userConfirmed: true,
        })
        saved(item, false)
        return
      }
      if (urls.length > 20 || urls.some((url) => !isWebLink(url) || url.length > 2048)) {
        setLinkMode('edit')
        throw Error(
          'http 또는 https 링크를 한 줄에 하나씩, 최대 20개까지 입력해 주세요. 주소는 각각 2,048자까지 가능합니다.',
        )
      }
      const values = {
        title: title.trim(),
        note,
        links: urls,
        ...(movable && parentId !== existing?.parentId ? { parentId } : {}),
        ...(kind !== 'project' && order !== '' ? { sortOrder: Number(order) } : {}),
        ...(kind === 'task' ? { assignee, status: next, dependsOn: deps } : {}),
      }
      if (movable && !parent) throw Error('소속을 선택해 주세요.')
      if (!values.title) throw Error('제목을 입력해 주세요.')
      let item = existing
        ? await request<Item>('items/' + existing.id, 'PATCH', { ...values, version: existing.version })
        : projectId
          ? tree.byId.get(projectId)!
          : await request<Item>('items', 'POST', { ...values, parentId: parent?.id ?? null, kind })
      if (!existing && kind === 'project' && work.trim()) {
        setProjectId(item.id)
        try {
          item = await request<Item>('items', 'POST', { title: work.trim(), parentId: item.id, kind: 'work' })
        } catch (e) {
          throw Error('프로젝트는 저장되었습니다. 일감을 다시 확인해 주세요. ' + (e as Error).message)
        }
      }
      saved(item, !existing)
    } catch (e) {
      setErr((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  const canSub = existing && !archive && !['done', 'discarded', 'candidate'].includes(existing.status)
  return (
    <Modal
      close={close}
      drawer={!!existing}
      title={existing ? kindLabel[kind] + ' 상세  #' + existing.id : '새 ' + kindLabel[kind]}
    >
      <form
        className="item-editor"
        onSubmit={(e) => {
          e.preventDefault()
          void submit()
        }}
      >
        <div className="form-body">
          {parent && (
            <div className="lineage">
              <b>소속</b>
              <Path tree={tree} item={parent} />
              {parent.title}
            </div>
          )}
          {archive && (
            <div className="hint">완료한 에픽에 속한 기록입니다. 다시 열면 작업을 이어갈 수 있습니다.</div>
          )}
          {changed && (
            <div className="hint error">
              다른 세션에서 수정했습니다. 입력하던 내용을 확인한 뒤 최신 버전을 불러오세요.
              <button type="button" className="text-link" onClick={() => onEdit({ item: current! })}>
                최신 버전 불러오기
              </button>
            </div>
          )}
          <label>
            제목
            <input
              data-focus={!existing ? '' : undefined}
              placeholder={
                kind === 'project'
                  ? '프로젝트 이름을 입력하세요'
                  : kind === 'work'
                    ? '일감 제목을 입력하세요'
                    : kind === 'group'
                      ? '예) 개발, 배포 준비, QA'
                      : '작업할 내용을 입력하세요'
              }
              maxLength={160}
              required
              disabled={locked || !!projectId}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          </label>
          {kind === 'project' && !existing && (
            <label>
              첫 일감 <em>선택</em>
              <input
                placeholder="일감 제목을 입력하세요"
                value={work}
                maxLength={160}
                onChange={(e) => setWork(e.target.value)}
              />
            </label>
          )}
          <NoteField note={note} body={body} plans={plans} update={setNote} locked={locked || !!projectId} />
          <RelatedLinks
            links={links}
            urls={urls}
            references={references}
            update={setLinks}
            locked={locked || !!projectId}
            mode={linkMode}
            setMode={setLinkMode}
          />
          {kind === 'task' && (
            <div className="fields">
              <label>
                상태
                {candidate || locked ? (
                  <div className="read">
                    <Badge status={status} />
                  </div>
                ) : (
                  <select
                    aria-label="상태"
                    value={status}
                    onChange={(e) => setStatus(e.target.value as Status)}
                  >
                    {visibleStates
                      .filter((s) => !existing || s !== 'candidate')
                      .map((s) => (
                        <option key={s} value={s}>
                          {stateLabel[s]}
                        </option>
                      ))}
                  </select>
                )}
              </label>
              <label>
                담당자
                {locked ? (
                  <div className="read">
                    <Person who={assignee} />
                  </div>
                ) : (
                  <select
                    aria-label="담당자"
                    value={assignee ?? ''}
                    onChange={(e) => setAssignee((e.target.value as Actor) || null)}
                  >
                    <option value="">미지정</option>
                    {actors.map((a) => (
                      <option key={a}>{a}</option>
                    ))}
                  </select>
                )}
              </label>
            </div>
          )}
          {kind !== 'project' && !locked && (
            <div className="placement">
              <div className="fields">
                {movable && (
                  <label>
                    {existing ? '소속 변경' : '소속'}
                    <select
                      aria-label="소속"
                      value={parentId}
                      onChange={(e) => {
                        const id = Number(e.target.value)
                        setParentId(id)
                        setOrder(id === existing?.parentId ? String(existing.sortOrder) : '')
                      }}
                    >
                      {parents.map((i) => (
                        <option key={i.id} value={i.id}>
                          {tree
                            .lineage(i)
                            .map((n) => n.title)
                            .join(' › ')}{' '}
                          · {kindLabel[i.kind]} #{i.id}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                <label>
                  정렬 순서
                  <input
                    type="number"
                    min={0}
                    step={1}
                    max={Number.MAX_SAFE_INTEGER}
                    placeholder="맨 뒤"
                    value={order}
                    onChange={(e) => setOrder(e.target.value)}
                    required={!!existing && existing.parentId === parentId}
                  />
                </label>
              </div>
              <p>같은 소속에서 작은 숫자부터 표시합니다.</p>
              {!!siblings.length && (
                <details>
                  <summary>같은 소속 순서 보기 ({siblings.length})</summary>
                  {siblings.map((i) => (
                    <p key={i.id}>
                      {i.sortOrder} · {i.title}
                    </p>
                  ))}
                </details>
              )}
              {existing && original?.id !== parentId && (
                <div className="hint">하위 항목과 함께 이동합니다. 선행 작업은 그대로 유지됩니다.</div>
              )}
            </div>
          )}
          {kind === 'task' && !!validDeps.length && (
            <details open={deps.length > 0 || undefined}>
              <summary>선행 작업 ({deps.length})</summary>
              <div className="dep-list">
                {validDeps.map((i) => (
                  <label key={i.id}>
                    <input
                      type="checkbox"
                      disabled={locked}
                      checked={deps.includes(i.id)}
                      onChange={(e) =>
                        setDeps(e.target.checked ? [...deps, i.id] : deps.filter((id) => id !== i.id))
                      }
                    />
                    #{i.id} {i.title}
                    <Badge status={i.status} />
                  </label>
                ))}
              </div>
            </details>
          )}
          {existing && tree.blockedBy(existing).length > 0 && (
            <div className="hint">
              <ShieldAlert size={15} /> 선행 작업이 남아 있습니다.
            </div>
          )}
          {existing && (canSub || !!sub.length) && (
            <div className="related">
              <strong>
                {kind === 'project' ? '일감' : '하위 작업'} {sub.length}
              </strong>
              {sub.map((i) => (
                <button key={i.id} type="button" onClick={() => onEdit({ item: i })}>
                  {i.kind === 'task' ? (
                    <Badge status={i.status} />
                  ) : (
                    kindLabel[i.kind] + ' ' + progress(tree.descendants(i.id)).percent + '%'
                  )}
                  {i.title}
                  <ChevronRight size={14} />
                </button>
              ))}
              {canSub && canContain(kind, 'group') && (
                <button
                  type="button"
                  className="text-link"
                  onClick={() => onEdit({ parent: existing, kind: 'group' })}
                >
                  <Plus size={14} /> 그룹 추가
                </button>
              )}
              {canSub && (
                <button type="button" className="text-link" onClick={() => onEdit({ parent: existing })}>
                  <Plus size={14} />
                  {kind === 'project' ? '일감' : '하위 작업'} 추가
                </button>
              )}
            </div>
          )}
          {existing && (
            <div className="history-section">
              <button className="text-link" type="button" onClick={() => setExpanded(!expanded)}>
                <History size={15} />
                {expanded ? '변경 이력 닫기' : '변경 이력 보기'}
              </button>
              {expanded && (
                <>
                  <ChangeLog changes={changes} tree={tree} />
                  {more && (
                    <button
                      type="button"
                      className="text-link"
                      onClick={() =>
                        request<Change[]>('history?id=' + existing.id + '&before=' + changes.at(-1)!.seq)
                          .then((page) => {
                            setChanges([...changes, ...page])
                            setMore(page.length === 100)
                          })
                          .catch((e) => setErr(e.message))
                      }
                    >
                      이전 기록 더 보기
                    </button>
                  )}
                </>
              )}
            </div>
          )}
        </div>
        {err && (
          <p role="alert" className="error">
            {err}
          </p>
        )}
        <footer>
          {!locked && existing && canDiscardConfirmed(existing, tree) && (
            <button
              type="button"
              className="danger"
              disabled={busy || changed}
              onClick={() => submit('discarded')}
            >
              작업 폐기
            </button>
          )}
          {!archive && existing && existing.status !== 'discarded' && (
            <button type="button" className="text-link push" onClick={() => locate(existing)}>
              지도에서 보기
            </button>
          )}
          {archive ? (
            <>
              {existing?.id !== archive.id && (
                <button className="text-link push" type="button" onClick={() => onEdit({ item: archive })}>
                  에픽 보기
                </button>
              )}
              <button type="button" className="secondary" onClick={close}>
                닫기
              </button>
              <button type="button" className="primary" onClick={() => reopen(archive)}>
                에픽 다시 열기
              </button>
            </>
          ) : locked ? (
            <>
              <button
                type="button"
                className="primary"
                disabled={busy || changed}
                onClick={() => submit('candidate')}
              >
                후보 복원
              </button>
              <button className="secondary" type="button" onClick={close}>
                닫기
              </button>
            </>
          ) : (
            <>
              {candidate ? (
                <button
                  type="button"
                  className="danger"
                  disabled={busy || changed}
                  onClick={() => submit('discarded')}
                >
                  폐기
                </button>
              ) : (
                <button type="button" className="secondary" onClick={close}>
                  취소
                </button>
              )}
              <button
                type="submit"
                className={candidate ? 'secondary' : 'primary'}
                disabled={busy || changed}
              >
                {existing ? '저장' : kindLabel[kind] + ' 만들기'}
              </button>
              {candidate && (
                <button
                  className="primary"
                  type="button"
                  disabled={busy || changed}
                  onClick={() => submit('todo')}
                >
                  <Check size={15} />
                  확정
                </button>
              )}
            </>
          )}
        </footer>
      </form>
    </Modal>
  )
}
