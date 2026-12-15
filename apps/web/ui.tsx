import { useEffect, useRef, type ReactNode } from 'react'
import {
  X,
  Circle,
  CircleDashed,
  CircleCheck,
  PauseCircle,
  Hourglass,
  CircleDotDashed,
  Ban,
  Lightbulb,
  UserRound,
  ChevronRight,
} from 'lucide-react'
import {
  kindLabel,
  stateLabel,
  type Actor,
  type Change,
  type Item,
  type Status,
  type Tree,
} from '../../packages/shared/model'

export async function request<T>(path: string, method = 'GET', data?: unknown): Promise<T> {
  const res = await fetch('/api/' + path, {
    method,
    headers: data ? { 'Content-Type': 'application/json' } : {},
    body: JSON.stringify(data),
  })
  const json = await res.json()
  if (!res.ok) throw Error(json.error ?? '요청에 실패했습니다.')
  return json
}
export function Prerequisites({ item, tree }: { item: Item; tree: Tree }) {
  if (!item.dependsOn.length) return null
  const names = item.dependsOn.map((id) => '#' + id + ' ' + tree.byId.get(id)?.title).join(', ')
  const waiting = tree.blockedBy(item).length
  const label = '선행 작업 ' + names + (waiting ? ' · ' + waiting + '개 대기' : ' · 모두 완료')
  return (
    <span title={label} aria-label={label} className={'prerequisites ' + (waiting ? 'waiting' : '')}>
      선행 {item.dependsOn.length}
    </span>
  )
}
export function Badge({ status }: { status: Status }) {
  const Icon =
    {
      done: CircleCheck,
      doing: CircleDotDashed,
      todo: Circle,
      paused: PauseCircle,
      awaiting_verification: Hourglass,
      candidate: Lightbulb,
      discarded: Ban,
    }[status] ?? CircleDashed
  return (
    <span
      className={'badge ' + status}
      title={
        status === 'awaiting_verification' ? '다음 작업을 진행하려면 외부 확인이 필요합니다.' : undefined
      }
    >
      <Icon size={13} strokeWidth={2.3} />
      {stateLabel[status]}
    </span>
  )
}
export function Face({ who }: { who: Actor | null }) {
  return (
    <span className={'face ' + (who ?? 'none')} aria-label={who ?? '미지정'}>
      {who === '나' ? (
        '나'
      ) : who === 'Claude' ? (
        <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden>
          {Array.from({ length: 12 }, (_, i) => (
            <path
              key={i}
              d="M12 12L12 2.2"
              stroke="currentColor"
              strokeWidth={i % 3 === 0 ? 2.8 : 2.1}
              strokeLinecap="round"
              transform={`rotate(${i * 30} 12 12)`}
            />
          ))}
        </svg>
      ) : who === 'Codex' ? (
        <svg
          viewBox="0 0 24 24"
          width="18"
          height="18"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden
        >
          <path d="M8 6 2 12l6 6M16 6l6 6-6 6M14 4l-4 16" />
        </svg>
      ) : (
        <UserRound size={13} />
      )}
    </span>
  )
}
export function Person({ who }: { who: Actor | null }) {
  return (
    <span className="person">
      <Face who={who} />
      {who ?? '미지정'}
    </span>
  )
}
export function when(date: string) {
  const ms = Date.now() - Date.parse(date)
  return ms < 60000
    ? '방금'
    : ms < 3600000
      ? Math.floor(ms / 60000) + '분 전'
      : ms < 86400000
        ? Math.floor(ms / 3600000) + '시간 전'
        : new Date(date).toLocaleString('ko-KR', { month: 'short', day: 'numeric' })
}
export function Path({ tree, item }: { tree: Tree; item: Item }) {
  return (
    <span className="path">
      {tree
        .lineage(item)
        .slice(0, -1)
        .map((i) => (
          <span key={i.id}>
            {i.title}
            <ChevronRight size={12} />
          </span>
        ))}
    </span>
  )
}
export function ChangeLog({
  changes,
  tree,
  open,
}: {
  changes: Change[]
  tree: Tree
  open?: (i: Item) => void
}) {
  return (
    <div className="changes">
      {changes.map((c) => {
        const item = tree.byId.get(c.itemId)
        if (!item) return null
        const added = Object.keys(c.before).length === 0
        return (
          <div key={c.seq} className="change">
            <Face who={c.actor} />
            <div>
              <div className="line">
                <strong>{c.actor}</strong>
                <time title={new Date(c.at).toLocaleString('ko-KR')}>{when(c.at)}</time>
              </div>
              {open && (
                <button className="text-link" onClick={() => open(item)}>
                  {item.title}
                </button>
              )}
              <div>
                {added
                  ? kindLabel[item.kind] + ' 등록'
                  : Object.keys(c.after).map((k) => {
                      const key = k as keyof Change['after']
                      function field(v: Partial<Item>) {
                        if (key === 'parentId' && v.parentId)
                          return '#' + v.parentId + ' ' + (tree.byId.get(v.parentId)?.title ?? '')
                        if (key === 'status' && v.status) {
                          if (item!.kind === 'work') return v.status === 'done' ? '에픽 완료' : '진행 중'
                          return stateLabel[v.status]
                        }
                        if (Array.isArray(v[key])) return (v[key] as (number | string)[]).join(', ') || '없음'
                        return String(v[key] ?? '없음')
                      }
                      return (
                        <div className="diff" key={key}>
                          <b>
                            {
                              (
                                {
                                  title: '제목',
                                  parentId: '소속',
                                  sortOrder: '정렬 순서',
                                  status: '상태',
                                  links: '링크',
                                  note: '메모',
                                  assignee: '담당자',
                                  dependsOn: '선행 작업',
                                } as Record<string, string>
                              )[key]
                            }
                          </b>{' '}
                          {field(c.before)} → {field(c.after)}
                        </div>
                      )
                    })}
              </div>
            </div>
          </div>
        )
      })}
    </div>
  )
}
export function Modal({
  title,
  close,
  children,
  drawer = false,
}: {
  title: string
  close: () => void
  children: ReactNode
  drawer?: boolean
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dlg = ref.current!
    dlg.showModal()
    ;(dlg.querySelector('[data-focus]') as HTMLElement)?.focus()
    return () => dlg.close()
  }, [])
  return (
    <dialog
      ref={ref}
      className={drawer ? 'drawer' : ''}
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      aria-label={title}
      onClick={(e) => {
        if (e.target === ref.current) close()
      }}
    >
      <section>
        <header>
          <h2>{title}</h2>
          <button className="icon" aria-label="닫기" onClick={close}>
            <X size={19} />
          </button>
        </header>
        {children}
      </section>
    </dialog>
  )
}
