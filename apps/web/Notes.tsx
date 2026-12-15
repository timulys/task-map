import { useId, useRef, useState } from 'react'
import {
  ChevronDown,
  ExternalLink,
  Eye,
  FileText,
  Heading3,
  Link2,
  Pencil,
  ListPlus,
  ListChecks,
  Lightbulb,
  ClipboardCheck,
  ListTodo,
} from 'lucide-react'
import { noteSections, noteTemplate, noteTitles, type NoteEntry, type NoteGroup } from './noteSections'

const sectionIcons = new Map<string, typeof FileText>([
  [noteTitles[0], ListChecks],
  [noteTitles[1], Lightbulb],
  [noteTitles[2], ClipboardCheck],
  [noteTitles[3], ListTodo],
])

export function isWebLink(value: string) {
  return /^https?:\/\//i.test(value) && URL.canParse(value)
}

// Only promote a URL explicitly paired with a work plan label. Other links stay collapsed.
function extractPlans(note: string) {
  const lines = note.split(/\r?\n/)
  const plans = new Set<string>()
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim().replace(/^(?:#{1,6}|[-*•])\s+/, '')
    const markdown = line.match(/^\[웹\s*작업\s*계획서\]\((https?:\/\/\S+)\)$/i)
    const label = line.match(/^웹\s*작업\s*계획서(?:\s*[:：]\s*|\s+|$)(.*)$/)
    if (!markdown && !label) continue
    let url = markdown?.[1] ?? label?.[1]
    let end = i
    if (!url) {
      do end++
      while (end < lines.length && !lines[end].trim())
      url = lines[end]?.trim().replace(/^[-*•]\s+/, '')
    }
    if (!url || /\s/.test(url) || !isWebLink(url)) continue
    plans.add(url)
    lines.fill('', i, end + 1)
    i = end
  }
  return { lines, plans: [...plans] }
}

// Presentation only. Keep the original text, including inline URLs, in the note field.
export function readNote(note: string) {
  const references = new Map<string, string>()
  const { lines, plans } = extractPlans(note)
  const body = lines
    .map((line) => {
      const text = line.replace(
        /\[([^\[\]\n]*)\]\((https?:\/\/[^\s)]+)\)|<(https?:\/\/[^\s>]+)>|https?:\/\/[^\s<>"']+/gi,
        (raw, label, target, wrapped) => {
          const url = target ?? wrapped ?? raw.replace(/[.,;!?，。)\]}]+$/, '')
          if (!isWebLink(url)) return raw
          const caption = label && !isWebLink(label) ? label : ''
          references.set(url, caption || references.get(url) || '')
          if (line.trim().replace(/^[-*•]\s+/, '') === raw) return ''
          return caption || (wrapped || target ? '' : raw.slice(url.length))
        },
      )
      return text
    })
    .join('\n')
    .trim()
  return { body, references, plans }
}

function NoteLines({ entries, intro = false }: { entries: NoteEntry[]; intro?: boolean }) {
  return entries.map(({ text, bullet }, index) => {
    const step = !bullet && text.match(/^(\d+[.)])\s+([\s\S]+)$/)
    if (step)
      return (
        <p className="note-step" key={index}>
          <strong>{step[1]}</strong>
          <span>{step[2]}</span>
        </p>
      )
    return (
      <p key={index} className={bullet ? 'note-bullet' : 'note-paragraph'}>
        {text.split('\n').map((line, i) => {
          const prefix = line.match(/^(.{1,48}?)\s+\|\s+/)
          const headline = intro && index === 0 && i === 0 && !bullet && prefix
          const lead = prefix ?? line.match(/^(.{1,30}?)\s+·\s+/)
          return (
            <span key={i} className="note-line">
              {lead ? (
                <>
                  <strong className={headline ? 'note-title' : undefined}>{lead[1]}</strong>
                  {line.slice(headline ? lead[0].length : lead[1].length)}
                </>
              ) : (
                line
              )}
            </span>
          )
        })}
      </p>
    )
  })
}

function NoteParts({ parts }: { parts: NonNullable<NoteGroup['parts']> }) {
  const id = useId()
  const expandable = parts.flatMap((part, index) => (part.entries.length ? [index] : []))
  const [opened, setOpened] = useState(() => new Set(expandable.slice(0, 1)))
  const allOpen = expandable.every((index) => opened.has(index))
  function toggle(index: number) {
    setOpened((prev) => {
      const next = new Set(prev)
      if (next.has(index)) next.delete(index)
      else next.add(index)
      return next
    })
  }
  return (
    <div className="note-parts">
      {expandable.length > 1 && (
        <div className="note-parts-toolbar">
          <span>소제목 {parts.length}개</span>
          <button
            type="button"
            className="text-link"
            onClick={() => setOpened(new Set(allOpen ? [] : expandable))}
          >
            {allOpen ? '모두 접기' : '모두 펼치기'}
          </button>
        </div>
      )}
      {parts.map((part, index) => {
        const panelId = id + '-' + index
        const open = opened.has(index)
        return (
          <div className="note-part" key={panelId}>
            <h5>
              {part.entries.length ? (
                <button
                  type="button"
                  aria-expanded={open}
                  aria-controls={panelId}
                  onClick={() => toggle(index)}
                >
                  <span>{part.title}</span>
                  <ChevronDown size={16} aria-hidden />
                </button>
              ) : (
                <span>{part.title}</span>
              )}
            </h5>
            <div id={panelId} hidden={!open} className="note-part-body">
              <NoteLines entries={part.entries} />
            </div>
          </div>
        )
      })}
    </div>
  )
}

function NoteSection({ title, entries, parts }: NoteGroup) {
  const count = entries.length + (parts?.reduce((sum, part) => sum + part.entries.length, 0) ?? 0)
  const id = useId()
  const [open, setOpen] = useState(title === noteTitles[0])
  const Icon = sectionIcons.get(title) ?? FileText
  return (
    <div className="note-section">
      <h4>
        <button type="button" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>
          <Icon size={17} aria-hidden />
          <span>{title}</span>
          {count > 0 && <small>{count}건</small>}
          <ChevronDown size={16} aria-hidden />
        </button>
      </h4>
      <div id={id} hidden={!open} className="note-entries">
        <NoteLines entries={entries} intro={title === '일반 메모'} />
        {parts && <NoteParts parts={parts} />}
      </div>
    </div>
  )
}

function NoteBody({ body, hasLinks }: { body: string; hasLinks: boolean }) {
  const sections = noteSections(body)
  return (
    <div className="note-body" role="region" aria-label="메모 및 결정 사항">
      {sections.map((section) => (
        <NoteSection key={section.title} {...section} />
      ))}
      {!sections.length && (
        <p className="note-empty">
          {hasLinks ? '메모에 포함된 주소는 관련 링크에서 확인하세요.' : '저장된 메모가 없습니다.'}
        </p>
      )}
    </div>
  )
}

export function NoteField({
  note,
  body,
  plans,
  update,
  locked,
}: {
  note: string
  body: string
  plans: string[]
  update: (value: string) => void
  locked: boolean
}) {
  const [editing, setEditing] = useState(!note)
  const field = useRef<HTMLTextAreaElement>(null)
  function toggleSubtitle() {
    const input = field.current
    if (!input) return
    const start = input.value.slice(0, input.selectionStart).lastIndexOf('\n') + 1
    const offset = input.selectionStart
    const marker = '### '
    const marked = input.value.startsWith(marker, start)
    if (!marked && input.value.length + marker.length > input.maxLength) {
      input.setCustomValidity('소제목 표시를 넣으려면 메모에 네 글자 분량의 여유가 필요합니다.')
      input.reportValidity()
      input.setCustomValidity('')
      return
    }
    input.setRangeText(marked ? '' : marker, start, marked ? start + marker.length : start)
    update(input.value)
    input.focus()
    const caret = marked ? Math.max(start, offset - marker.length) : offset + marker.length
    input.setSelectionRange(caret, caret)
  }
  function insertTemplate() {
    if (note) return
    update(noteTemplate)
    const firstLine = noteTemplate.indexOf('- ') + 2
    requestAnimationFrame(() => {
      field.current?.focus()
      field.current?.setSelectionRange(firstLine, firstLine)
    })
  }
  return (
    <div className="note-block">
      <div className="note-heading">
        <strong>
          <FileText size={17} />
          메모 및 결정 사항
        </strong>
        <div className="note-actions">
          {editing && !locked && (
            <button
              type="button"
              className="text-link"
              onClick={toggleSubtitle}
              title="커서가 있는 줄에 소제목 표시(###)를 넣거나 뺍니다"
            >
              <Heading3 size={16} />
              소제목
            </button>
          )}
          {!locked &&
            (!note ? (
              <button type="button" className="text-link" onClick={insertTemplate}>
                <ListPlus size={16} />
                양식 넣기
              </button>
            ) : (
              <button type="button" className="text-link" onClick={() => setEditing(!editing)}>
                {editing ? (
                  <>
                    <Eye size={15} />
                    미리보기
                  </>
                ) : (
                  <>
                    <Pencil size={14} />
                    메모 편집
                  </>
                )}
              </button>
            ))}
        </div>
      </div>
      {editing && !locked ? (
        <textarea
          ref={field}
          aria-label="메모 및 결정 사항"
          rows={11}
          maxLength={12000}
          value={note}
          onChange={(e) => update(e.target.value)}
          placeholder={
            '진행 내용\n지금까지 어떤 작업을 했나요?\n\n결정 사항 및 이유\n어떤 배경에서 무엇을 결정했나요?\n\n검증 결과\n어떻게 확인했고 결과는 어땠나요?\n\n남은 작업\n다음에 할 일이나 확인이 필요한 내용을 적어 주세요.'
          }
        />
      ) : (
        <>
          {plans.map((url, index) => (
            <a
              key={url}
              className="note-plan"
              href={url}
              target="_blank"
              rel="noopener noreferrer"
              title={url}
            >
              <FileText size={17} aria-hidden />웹 작업계획서{plans.length > 1 ? ' ' + (index + 1) : ''} 열기
              <ExternalLink size={16} aria-hidden />
            </a>
          ))}
          {(body || !plans.length) && <NoteBody body={body} hasLinks={!!note.trim() && !body} />}
        </>
      )}
    </div>
  )
}

export type LinkMode = 'closed' | 'view' | 'edit'

export function RelatedLinks({
  links,
  urls,
  references,
  update,
  locked,
  mode,
  setMode,
}: {
  links: string
  urls: string[]
  references: Map<string, string>
  update: (value: string) => void
  locked: boolean
  mode: LinkMode
  setMode: (mode: LinkMode) => void
}) {
  const all = [...new Set([...urls, ...references.keys()])]
  const open = mode !== 'closed'
  const editing = mode === 'edit' && !locked
  if (locked && !all.length) return null
  return (
    <div className="related-links">
      <button
        type="button"
        className="links-toggle"
        aria-expanded={open}
        onClick={() =>
          setMode(open ? 'closed' : !all.length || urls.some((url) => !isWebLink(url)) ? 'edit' : 'view')
        }
      >
        <Link2 size={17} />
        관련 링크 <span>{all.length}</span>
        <ChevronDown size={16} />
      </button>
      {open && (
        <div className="link-content">
          {editing ? (
            <label>
              링크 주소
              <textarea
                value={links}
                rows={Math.min(7, Math.max(3, urls.length + 1))}
                onChange={(e) => update(e.target.value)}
                placeholder="https://… (한 줄에 하나씩)"
              />
            </label>
          ) : (
            all.map(
              (url) =>
                isWebLink(url) && (
                  <a href={url} title={url} key={url} rel="noreferrer" target="_blank">
                    <span>
                      {references.get(url) && <strong>{references.get(url)}</strong>}
                      {url}
                    </span>
                    {references.has(url) && <small>메모</small>}
                    <ExternalLink size={14} />
                  </a>
                ),
            )
          )}
          {editing && !!references.size && <p>메모에 적은 주소는 메모 편집에서 변경할 수 있습니다.</p>}
          {!locked && (
            <button
              className="text-link"
              type="button"
              onClick={() => setMode(editing ? 'view' : 'edit')}
              disabled={editing && urls.some((url) => !isWebLink(url))}
            >
              {editing ? '목록 보기' : urls.length ? '링크 편집' : '링크 추가'}
            </button>
          )}
        </div>
      )}
    </div>
  )
}
