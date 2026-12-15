import { createRoot } from 'react-dom/client'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Check,
  CircleCheck,
  RotateCcw,
  ChevronDown,
  ChevronRight,
  ChevronsUpDown,
  Command,
  Copy,
  Folder,
  FolderOpen,
  FolderPlus,
  History,
  Inbox,
  Layers,
  List,
  ListFilter,
  LockKeyhole,
  Network,
  PanelLeft,
  Pencil,
  Plus,
  Search,
  X,
  Workflow,
} from 'lucide-react'
import {
  actors,
  isStale,
  kindLabel,
  progress,
  rollup,
  committed,
  indexTree,
  stateLabel,
  visibleStates,
  type Actor,
  type Item,
  type Snapshot,
  type Status,
  type Tree,
  type Change,
} from '../../packages/shared/model'
import { Badge, ChangeLog, Face, Modal, Path, Person, Prerequisites, request, when } from './ui'
import { Editor, type Edit } from './Editor'
import TaskGraph from './TaskGraph'
import { useBranchFolds } from './useBranchFolds'
import './style.css'

type Screen = 'all' | 'inbox' | 'history' | number
type Dialog = 'connections' | 'search' | Edit | { complete: Item }
const initialState: Snapshot = { items: [], changes: [], revision: 0, lastSeen: {} }
const labels = { all: '전체 작업', inbox: '후보함', history: '활동 기록' }
const iconSet = { all: Layers, inbox: Inbox, history: History }
function getLocation(): Screen {
  const page = location.hash.slice(1)
  if (page === 'all' || page === 'inbox' || page === 'history') return page
  return Number(page) || 0
}
function App() {
  const [live, setLive] = useState<Snapshot>()
  const [online, setOnline] = useState(false)
  const [problem, setProblem] = useState(false)
  const [page, setPage] = useState<Screen>(getLocation)
  const [modal, setModal] = useState<Dialog>()
  const [focus, setFocus] = useState<{ id: number }>()
  const [sidebar, setSidebar] = useState(innerWidth > 800)
  const [view, setView] = useState<'map' | 'list'>(
    (localStorage.getItem('tm-view') ?? (innerWidth <= 620 ? 'list' : 'map')) === 'list' ? 'list' : 'map',
  )
  const [notice, setNotice] = useState('')
  const [collapsed, setCollapsed] = useState<number[]>([])
  const [review, setReview] = useState<'candidate' | 'discarded'>('candidate')
  const [filter, setFilter] = useState<Status | 'stale' | ''>('')
  const [owner, setOwner] = useState<Actor | ''>('')
  const [filters, setFilters] = useState(false)
  const [q, setQ] = useState('')
  const [more, setMore] = useState<Change[]>([])
  const [last, setLast] = useState(false)
  const counter = useRef(0)
  const load = useCallback(async () => {
    const tick = ++counter.current
    try {
      const next = await request<Snapshot>('state')
      if (tick === counter.current) {
        setLive(next)
        setProblem(false)
      }
      return next
    } catch {
      if (tick === counter.current) setProblem(true)
    }
  }, [])
  useEffect(() => {
    void load()
    const stream = new EventSource('/api/events')
    stream.onmessage = () => {
      setOnline(true)
      void load()
    }
    stream.onerror = () => setOnline(false)
    function goBack() {
      setPage(getLocation())
      setModal(undefined)
      setFilter('')
      setOwner('')
    }
    function keys(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        if (!document.querySelector('dialog')) {
          setQ('')
          setModal('search')
        }
      }
      if (e.key === 'Escape') {
        setFilters(false)
        if (innerWidth <= 800) setSidebar(false)
      }
    }
    addEventListener('hashchange', goBack)
    addEventListener('keydown', keys)
    return () => {
      stream.close()
      removeEventListener('hashchange', goBack)
      removeEventListener('keydown', keys)
    }
  }, [load])
  useEffect(() => {
    if (notice) {
      const t = setTimeout(() => setNotice(''), 3500)
      return () => clearTimeout(t)
    }
  }, [notice])
  const state = live ?? initialState
  const all = useMemo(() => indexTree(state.items), [state])
  const tree = useMemo(() => indexTree(all.active), [all])
  const archivedTarget = typeof page === 'number' && all.archived.has(page)
  useEffect(() => {
    if (!archivedTarget) return
    setPage('history')
    window.history.replaceState(null, '', '#history')
    setFilter('')
    setOwner('')
    setFilters(false)
  }, [archivedTarget])
  const projects = tree.under(null)
  const recent = tree.byId.get(Number(localStorage.getItem('tm-recent')))
  const fallback =
    (recent && (recent.kind === 'work' || recent.kind === 'project') ? recent : null) ??
    tree.under(projects[0]?.id)[0] ??
    projects[0]
  const target = typeof page === 'number' && !archivedTarget ? (tree.byId.get(page) ?? fallback) : undefined
  const root = target?.kind === 'task' || target?.kind === 'group' ? tree.lineage(target)[1] : target
  useEffect(() => {
    if (root) localStorage.setItem('tm-recent', String(root.id))
  }, [root])
  const path = root ? tree.lineage(root) : []
  const current: Screen = root?.id ?? (typeof page === 'number' ? 'all' : page)
  const title = root?.title ?? labels[current as keyof typeof labels] ?? labels.all
  const items = root ? tree.descendants(root.id) : all.active
  const candidates = all.active.filter((i) => i.status === 'candidate')
  const { overall: score, scores } = rollup(root ? [root, ...items] : items)
  const pendingCount = items.filter((i) => committed(i) && i.status !== 'done').length
  const count = items.filter((i) => i.status === 'candidate').length
  const history = useMemo(
    () => [...state.changes, ...more.filter((c) => c.seq < (state.changes.at(-1)?.seq ?? 0))],
    [state, more],
  )
  const matches = items.filter(
    (i) =>
      i.kind === 'task' &&
      (page === 'inbox' ? i.status === review : i.status !== 'discarded') &&
      (!owner || i.assignee === owner) &&
      (filter === 'stale' ? isStale(i) : !filter || i.status === filter),
  )
  const visible = new Set(matches.map((i) => i.id))
  if (root) {
    if (!owner && !filter)
      items.filter((i) => i.kind === 'work' || i.kind === 'group').forEach((i) => visible.add(i.id))
    for (const i of items.slice().reverse()) if (visible.has(i.id) && i.parentId) visible.add(i.parentId)
  }
  const close = () => setModal(undefined)
  const open = (item: Item) => setModal({ item })
  const add = (parent: Item | null) => setModal({ parent })
  function navigate(to: Screen) {
    setPage(to)
    location.hash = String(to)
    setOwner('')
    setFilter('')
    setFilters(false)
    close()
    if (innerWidth <= 800) setSidebar(false)
  }
  function changeView(next: 'map' | 'list') {
    setView(next)
    localStorage.setItem('tm-view', next)
  }
  function locate(i: Item) {
    const p = tree.lineage(i)
    navigate(i.kind === 'task' || i.kind === 'group' ? p[1].id : i.id)
    changeView('map')
    setFocus({ id: i.id })
    setCollapsed((v) => v.filter((id) => id !== p[0].id))
  }
  async function saved(i: Item, isNew: boolean) {
    const next = await load()
    close()
    const closed = next && indexTree(next.items).archived.get(i.id)
    if (closed) {
      navigate('history')
      setNotice(
        closed.completedVia === 'automatic'
          ? '모든 작업이 끝나 에픽을 활동 기록으로 옮겼습니다.'
          : '에픽을 활동 기록으로 옮겼습니다.',
      )
      return
    }
    if (i.kind === 'work' && all.archived.has(i.id) && i.status === 'todo') {
      navigate(i.id)
      setCollapsed((list) => list.filter((id) => id !== i.parentId))
      setNotice('에픽을 다시 열었습니다.')
      return
    }
    if (isNew && (i.kind === 'work' || i.kind === 'project')) navigate(i.id)
    if (
      root &&
      next &&
      (i.kind === 'task' || i.kind === 'group') &&
      (isNew || tree.byId.get(i.id)?.parentId !== i.parentId)
    ) {
      const path = indexTree(next.items).lineage(i)
      if (!path.some((a) => a.id === root.id)) navigate(path[1].id)
    }
    if (isNew) setCollapsed((c) => c.filter((id) => id !== i.parentId))
    setNotice(
      i.status === 'discarded'
        ? '작업을 폐기했습니다.'
        : isNew
          ? kindLabel[i.kind] + (i.kind === 'project' ? '를' : '을') + ' 만들었습니다.'
          : '변경 사항을 저장했습니다.',
    )
  }
  async function decide(i: Item, status: Status) {
    try {
      await saved(await request<Item>('items/' + i.id, 'PATCH', { version: i.version, status }), false)
    } catch (e) {
      close()
      setNotice((e as Error).message)
    }
  }
  const newAction = () => add(root ?? null)
  if (!live)
    return (
      <div className="splash">
        <img src="/mark.svg" width={36} alt="" />
        {problem ? (
          <>
            <h3>서버에 연결할 수 없습니다.</h3>
            <button className="secondary" onClick={load}>
              다시 연결
            </button>
          </>
        ) : (
          'Task Map'
        )}
      </div>
    )
  return (
    <div className={'shell ' + (sidebar ? 'show-side' : '')}>
      {sidebar && <button className="shade" aria-label="메뉴 닫기" onClick={() => setSidebar(false)} />}
      <aside>
        <div className="brand">
          <img src="/mark.svg" width={31} height={31} alt="" />
          Task Map
        </div>
        <button
          className="search"
          onClick={() => {
            setQ('')
            setModal('search')
          }}
        >
          <Search size={16} />
          검색
          <span>
            <Command size={12} />K
          </span>
        </button>
        <nav>
          {(Object.keys(labels) as (keyof typeof labels)[]).map((k) => {
            const Icon = iconSet[k]
            return (
              <button key={k} className={current === k ? 'active' : ''} onClick={() => navigate(k)}>
                <Icon size={17} />
                {labels[k]}
                {k === 'inbox' && candidates.length > 0 && (
                  <small className="tag-count">{candidates.length}</small>
                )}
              </button>
            )
          })}
        </nav>
        <div className="subhead">
          프로젝트
          <button className="icon" title="새 프로젝트" onClick={() => add(null)}>
            <Plus size={16} />
          </button>
        </div>
        <nav className="projects">
          {projects.map((p, idx) => {
            const fold = collapsed.includes(p.id)
            return (
              <div key={p.id} className={'project p' + (idx % 4)}>
                <div className={current === p.id ? 'folder active' : 'folder'}>
                  <button
                    className="icon"
                    aria-label={fold ? '프로젝트 펼치기' : '프로젝트 접기'}
                    onClick={() =>
                      setCollapsed(fold ? collapsed.filter((id) => id !== p.id) : [...collapsed, p.id])
                    }
                  >
                    {fold ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
                  </button>
                  <button className="pname" onClick={() => navigate(p.id)}>
                    <Folder size={17} fill="currentColor" />
                    <span>{p.title}</span>
                  </button>
                  <button className="icon" title="일감 추가" onClick={() => add(p)}>
                    <Plus size={14} />
                  </button>
                </div>
                {!fold && (
                  <div className="works">
                    {tree.under(p.id).map((w) => (
                      <button
                        key={w.id}
                        className={current === w.id ? 'active' : ''}
                        title={w.title}
                        onClick={() => navigate(w.id)}
                      >
                        <Workflow size={15} />
                        <span>{w.title}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )
          })}
        </nav>
        <div className="user-panel">
          <div className={'online ' + (!online || problem ? 'offline' : '')}>
            <i />
            {online && !problem ? '로컬 서버 연결됨' : '다시 연결하는 중'}
          </div>
          <button onClick={() => setModal('connections')}>
            <Face who="나" />
            <div>
              나<small>개인 워크스페이스</small>
            </div>
            <ChevronsUpDown size={16} />
          </button>
        </div>
      </aside>
      <main>
        <div className="top-bar">
          <button className="icon" aria-label="사이드바 전환" onClick={() => setSidebar(!sidebar)}>
            <PanelLeft size={18} />
          </button>
          <span className="vline" />
          <div className="crumb">
            {root ? (
              <>
                {path.map((p, i) => (
                  <button key={p.id} onClick={() => navigate(p.id)}>
                    {i === 0 ? <FolderOpen size={16} /> : <ChevronRight size={14} />}
                    <span>{p.title}</span>
                  </button>
                ))}
              </>
            ) : (
              title
            )}
          </div>
          <button className="connections" onClick={() => setModal('connections')} title="AI 연결 정보">
            <Face who="Claude" />
            <Face who="Codex" />
            <span>AI 연결</span>
            <ChevronDown size={13} />
          </button>
          {root?.kind === 'work' && (
            <button className="secondary add-group" onClick={() => setModal({ parent: root, kind: 'group' })}>
              <FolderPlus size={16} /> 그룹 추가
            </button>
          )}
          <button className="primary" onClick={newAction}>
            <Plus size={17} />
            {!root ? '새 프로젝트' : root.kind === 'project' ? '일감 추가' : '작업 추가'}
          </button>
        </div>
        <section className="page-title">
          <div className="page-head">
            <div>
              <h1 title={title}>{title}</h1>
              {root && (
                <button className="icon" title="정보 수정" onClick={() => open(root)}>
                  <Pencil size={15} />
                </button>
              )}
            </div>
            {projects.length > 0 && page !== 'history' && page !== 'inbox' && (
              <div className="summary" title="확정된 최하위 작업만 집계합니다.">
                <span className="meter">
                  <i style={{ width: score.percent + '%' }} />
                </span>
                <strong>{score.percent}%</strong>
                <span className="sdot" /> 최하위 작업 {score.done} / {score.total} 완료
                {count > 0 && (
                  <button onClick={() => navigate('inbox')}>
                    <Inbox size={13} />
                    후보 {count}
                  </button>
                )}
              </div>
            )}
            {page === 'inbox' && <p>대화에서 수집한 작업을 검토하고 확정해 주세요.</p>}
            {page === 'history' && <p>최근 변경 사항부터 표시합니다.</p>}
          </div>
          <div className="tools">
            {root?.kind === 'work' && (
              <button className="secondary complete-work" onClick={() => setModal({ complete: root })}>
                <CircleCheck size={16} />
                에픽 완료
              </button>
            )}
            {root && (
              <div className="switch">
                <button onClick={() => changeView('map')} className={view === 'map' ? 'selected' : ''}>
                  <Network size={16} />
                  마인드맵
                </button>
                <button onClick={() => changeView('list')} className={view === 'list' ? 'selected' : ''}>
                  <List size={17} />
                  목록
                </button>
              </div>
            )}
            {page === 'inbox' && (
              <div className="switch">
                {(['candidate', 'discarded'] as const).map((v) => (
                  <button key={v} className={review === v ? 'selected' : ''} onClick={() => setReview(v)}>
                    {v === 'candidate' ? '검토 대기' : '폐기됨'}
                  </button>
                ))}
              </div>
            )}
            {projects.length > 0 && page !== 'history' && page !== 'inbox' && (
              <>
                <button
                  className={'secondary ' + (owner || filter ? 'filtered' : '')}
                  title="필터"
                  onClick={() => setFilters(!filters)}
                >
                  <ListFilter size={16} />
                  필터{owner || filter ? ' ' + [owner, filter].filter(Boolean).length : ''}
                </button>
                {filters && (
                  <>
                    <div className="clickguard" onClick={() => setFilters(false)} />
                    <div className="popover">
                      <label>
                        상태
                        <select value={filter} onChange={(e) => setFilter(e.target.value as typeof filter)}>
                          <option value="">모든 상태</option>
                          {visibleStates.map((s) => (
                            <option key={s} value={s}>
                              {stateLabel[s]}
                            </option>
                          ))}
                          <option value="stale">7일 이상 미변경</option>
                        </select>
                      </label>
                      <label>
                        담당자
                        <select value={owner} onChange={(e) => setOwner(e.target.value as Actor)}>
                          <option value="">모든 담당자</option>
                          {actors.map((a) => (
                            <option key={a}>{a}</option>
                          ))}
                        </select>
                      </label>
                      <div className="line">
                        <button
                          className="text-link"
                          onClick={() => {
                            setOwner('')
                            setFilter('')
                          }}
                        >
                          초기화
                        </button>
                        <button className="primary" onClick={() => setFilters(false)}>
                          완료
                        </button>
                      </div>
                    </div>
                  </>
                )}
              </>
            )}
          </div>
        </section>
        {!projects.length && current === 'all' ? (
          <section className="welcome">
            <span className="intro-icon">
              <Network size={33} />
            </span>
            <h2>첫 프로젝트를 만들어 보세요</h2>
            <p>일감과 작업을 추가하면 마인드맵과 목록에서 함께 볼 수 있습니다.</p>
            <button className="primary" onClick={newAction}>
              <Plus size={16} />
              프로젝트 만들기
            </button>
          </section>
        ) : root && view === 'map' ? (
          <TaskGraph
            key={root.id}
            focus={focus}
            root={root}
            tree={tree}
            visible={visible}
            scores={scores}
            open={open}
            add={add}
          />
        ) : (
          <div className="scroll-area">
            {page === 'history' ? (
              <div className="audit">
                {all.completedWorks.length > 0 && (
                  <section className="completed-works">
                    <h2>
                      완료한 에픽 <span>{all.completedWorks.length}</span>
                    </h2>
                    {all.completedWorks.map((w) => {
                      const members = all.descendants(w.id)
                      const stats = progress(members)
                      const ideas = members.filter((c) => c.status === 'candidate').length
                      return (
                        <div key={w.id} className="completed-row">
                          <button className="completed-title" onClick={() => open(w)}>
                            <CircleCheck size={20} />
                            <span>
                              <small>
                                {all.byId.get(w.parentId!)?.title} ·{' '}
                                {w.completedVia === 'automatic' ? '자동 완료' : '직접 완료'} · {w.updatedBy} ·{' '}
                                <time title={new Date(w.updatedAt).toLocaleString('ko-KR')}>
                                  {when(w.updatedAt)}
                                </time>
                              </small>
                              <strong>{w.title}</strong>
                              <small>
                                최하위 작업 {stats.done}/{stats.total} 완료
                                {ideas > 0 ? ' · 미검토 후보 ' + ideas + '개' : ''}
                              </small>
                            </span>
                          </button>
                          <button className="secondary" onClick={() => decide(w, 'todo')}>
                            <RotateCcw size={14} />
                            다시 열기
                          </button>
                        </div>
                      )
                    })}
                    <h2>변경 내역</h2>
                  </section>
                )}
                {!history.length && <p className="empty">아직 변경 기록이 없습니다.</p>}
                <ChangeLog changes={history} tree={all} open={open} />
                {history.length >= 100 && !last && (
                  <button
                    className="secondary"
                    onClick={() =>
                      request<Change[]>('history?before=' + history.at(-1)!.seq)
                        .then((list) => {
                          setMore([...more, ...list])
                          setLast(list.length < 100)
                        })
                        .catch((e) => setNotice(e.message))
                    }
                  >
                    이전 기록 더 보기
                  </button>
                )}
              </div>
            ) : (
              <TaskList
                key={page}
                {...{ tree, root, visible, matches, open, add, decide, scores }}
                inbox={page === 'inbox'}
              />
            )}
          </div>
        )}
      </main>
      {notice && (
        <button className="snack" role="status" onClick={() => setNotice('')}>
          {notice}
          <X size={14} />
        </button>
      )}
      {modal === 'connections' && <Connections live={live} close={close} />}
      {modal === 'search' && (
        <Modal title="작업 검색" close={close}>
          <div className="form-body">
            <input
              data-focus=""
              placeholder="제목, 메모 또는 #번호 검색"
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
            <div className="results">
              {all.active
                .filter(
                  (i) =>
                    i.status !== 'discarded' &&
                    (!q ||
                      q === '#' + i.id ||
                      (i.title + ' ' + i.note).toLowerCase().includes(q.toLowerCase())),
                )
                .map((i) => (
                  <button key={i.id} onClick={() => open(i)}>
                    <div>
                      <Path tree={tree} item={i} />
                      {i.title}
                    </div>
                    {i.kind === 'task' ? <Badge status={i.status} /> : kindLabel[i.kind]}
                  </button>
                ))}
              <p className="no-results">검색 결과가 없습니다.</p>
            </div>
          </div>
        </Modal>
      )}
      {modal && typeof modal === 'object' && 'complete' in modal && (
        <Modal title="에픽 완료" close={close}>
          <div className="form-body">
            <strong>{modal.complete.title}</strong>
            <p>
              에픽과 하위 작업을 대시보드에서 숨깁니다. 활동 기록에서 내용을 확인하거나 다시 열 수 있습니다.
            </p>
            {(pendingCount > 0 || count > 0) && (
              <div className="hint">
                미완료 작업 {pendingCount}개와 미검토 후보 {count}개는 현재 상태로 보관됩니다.
              </div>
            )}
          </div>
          <footer>
            <button className="secondary" onClick={close}>
              취소
            </button>
            <button className="primary" onClick={() => decide(modal.complete, 'done')}>
              완료하고 활동 기록으로 이동
            </button>
          </footer>
        </Modal>
      )}
      {modal && typeof modal === 'object' && !('complete' in modal) && (
        <Editor
          key={'item' in modal ? modal.item.id + '-' + modal.item.version : 'new' + modal.parent?.id}
          edit={modal}
          {...{ state, close, saved, locate }}
          tree={all}
          reopen={(i) => decide(i, 'todo')}
          onEdit={setModal}
        />
      )}
    </div>
  )
}

function TaskList({
  root,
  tree,
  visible,
  matches,
  scores,
  inbox,
  open,
  add,
  decide,
}: {
  root?: Item
  tree: Tree
  visible: Set<number>
  matches: Item[]
  scores: ReturnType<typeof rollup>['scores']
  inbox: boolean
  open: (i: Item) => void
  add: (p: Item) => void
  decide: (i: Item, status: Status) => void
}) {
  const { folds, toggle } = useBranchFolds(tree)
  const rows: { item: Item; level: number }[] = []
  if (root) {
    const queue = tree
      .under(root.id)
      .map((item) => ({ item, level: 0 }))
      .reverse()
    while (queue.length) {
      const next = queue.pop()!
      if (!visible.has(next.item.id)) continue
      rows.push(next)
      if (!folds.has(next.item.id))
        queue.push(
          ...tree
            .under(next.item.id)
            .map((item) => ({ item, level: next.level + 1 }))
            .reverse(),
        )
    }
  } else
    for (const item of matches.slice().sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)))
      rows.push({ item, level: 0 })
  if (!rows.length)
    return (
      <div className="empty">
        <Inbox size={32} />
        {inbox ? '검토할 항목이 없습니다.' : '표시할 작업이 없습니다.'}
      </div>
    )
  return (
    <div className="item-list">
      <div className="table-head">
        <span>작업 이름</span>
        <span>상태</span>
        <span>{root ? '담당자 / 진행률' : '담당자'}</span>
        <span>최근 변경</span>
        <span />
      </div>
      {rows.map(({ item: i, level }) => {
        const children = root && tree.under(i.id).some((c) => visible.has(c.id))
        return (
          <div key={i.id} className={'row ' + i.kind}>
            <div className="row-name" style={{ paddingLeft: Math.min(level, 6) * 18 }}>
              {children ? (
                <button
                  className="icon"
                  aria-label={i.title + (folds.has(i.id) ? ' 하위 작업 펼치기' : ' 하위 작업 접기')}
                  aria-expanded={!folds.has(i.id)}
                  title={folds.has(i.id) ? '바로 아래 한 단계만 펼치기' : '하위 작업 접기'}
                  onClick={() => toggle(i.id)}
                >
                  {folds.has(i.id) ? <ChevronRight size={15} /> : <ChevronDown size={15} />}
                </button>
              ) : (
                root && <span className="stub" />
              )}
              <button className="item-title" onClick={() => open(i)}>
                {!root && <Path tree={tree} item={i} />}
                {i.kind === 'group' && <Folder size={16} />}
                <span>{i.title}</span>
                <Prerequisites item={i} tree={tree} />
                {tree.blockedBy(i).length > 0 && <LockKeyhole size={14} aria-label="선행 작업 대기" />}
                {isStale(i) && <small>7일 이상 미변경</small>}
              </button>
            </div>
            <button className="status-cell" onClick={() => open(i)}>
              {i.kind === 'task' ? <Badge status={i.status} /> : kindLabel[i.kind]}
            </button>
            {i.kind === 'task' ? (
              <Person who={i.assignee} />
            ) : (
              <span className="subs">
                {scores.get(i.id)?.done}/{scores.get(i.id)?.total} 완료
              </span>
            )}
            <time title={new Date(i.updatedAt).toLocaleString('ko-KR')}>{when(i.updatedAt)}</time>
            <div className="row-actions">
              {i.status === 'candidate' ? (
                <>
                  <button className="icon" title="후보 확정" onClick={() => decide(i, 'todo')}>
                    <Check size={17} />
                  </button>
                  <button className="icon" title="후보 폐기" onClick={() => decide(i, 'discarded')}>
                    <X size={16} />
                  </button>
                </>
              ) : i.status === 'discarded' ? (
                <button className="text-link" onClick={() => decide(i, 'candidate')}>
                  복원
                </button>
              ) : (
                i.status !== 'done' && (
                  <button className="icon" title="하위 작업 추가" onClick={() => add(i)}>
                    <Plus size={16} />
                  </button>
                )
              )}
            </div>
          </div>
        )
      })}
    </div>
  )
}

function Connections({ live, close }: { live: Snapshot; close: () => void }) {
  const [msg, setMsg] = useState('')
  return (
    <Modal title="AI 연결" close={close}>
      <div className="form-body">
        <p>
          이 Mac에서 Claude Code 또는 Codex의 새 세션을 열고 아래 스킬을 호출하세요. 로컬 서버가 실행 중이어야
          합니다.
        </p>
        {(['Claude', 'Codex'] as const).map((a) => {
          const url = location.origin + '/mcp/' + a.toLowerCase()
          return (
            <div key={a} className="agent">
              <div className="line">
                <Person who={a} />
                <small>
                  {live.lastSeen[a] ? '최근 요청 ' + when(live.lastSeen[a]) : '서버 시작 후 요청 없음'}
                </small>
              </div>

              <code>
                {url}
                <button
                  className="icon"
                  title="주소 복사"
                  onClick={() =>
                    navigator.clipboard
                      .writeText(url)
                      .then(() => setMsg(a + ' 주소를 복사했습니다.'))
                      .catch(() => setMsg('주소를 직접 선택해 주세요.'))
                  }
                >
                  <Copy size={14} />
                </button>
              </code>
              <p>{a === 'Claude' ? '/task-map' : '$task-map'} 프로젝트 목록을 보여 주세요.</p>
            </div>
          )
        })}
        {msg && <div role="status">{msg}</div>}
        <div className="hint">
          두 세션에서 발견한 후속 작업은 스킬이 후보로 저장합니다. 후보함에서 검토 후 확정하거나 폐기할 수
          있습니다.
        </div>
      </div>
    </Modal>
  )
}
createRoot(document.getElementById('root')!).render(<App />)
