export const noteTitles = ['진행 내용', '결정 사항 및 이유', '검증 결과', '남은 작업'] as const
export const noteTemplate = noteTitles.map((title) => '## ' + title + '\n- ').join('\n\n')

const labels = new Map<string, string>()
function register(title: string, ...aliases: string[]) {
  for (const label of [title, ...aliases]) labels.set(label.replace(/\s/g, ''), title)
}
register(noteTitles[0], '진행 상황', '작업 내용', '완료한 일', '지금까지 한 일')
register(noteTitles[1], '결정과 이유', '결정 사항', '결정 및 이유')
register(noteTitles[2], '검증 내용', '테스트 결과')
register(noteTitles[3], '다음 할 일', '다음 작업', '남은 일', '후속 작업')
for (const label of ['배경', '목적', '이유']) register(label)

function heading(line: string) {
  const titleLine = line.match(/^#{1,6}\s+(.+)$/)
  const bracket = line.match(/^\[([^\]]+)\](?:\s*[:：]?\s+(.+))?$/)
  const bold = line.match(/^\*\*(.+?)\*\*$/)
  const marked = titleLine?.[1] ?? bracket?.[1] ?? bold?.[1]
  const clean = (marked ?? line).replace(/^[-*•]\s+/, '').replace(/^\*\*([^*]+)\*\*/, '$1')
  const inline = clean.match(/^([^:：]{1,32})[:：]\s*(.*)$/)
  const known = labels.get((inline?.[1] ?? clean).replace(/\s/g, ''))
  if (known) return { title: known, content: bracket?.[2] ?? inline?.[2] ?? '' }
  if (marked?.trim()) return { title: marked.trim(), content: bracket?.[2] ?? '' }
}

export type NoteEntry = { text: string; bullet: boolean }
type NotePart = { title: string; entries: NoteEntry[] }
export type NoteGroup = NotePart & { parts?: NotePart[] }

const general = '일반 메모'

// Older notes often use a short noun phrase on its own line before a paragraph.
// Restrict inference to free text. Lists, paths, dates and inline labels stay in the body.
function plainSubtitle(lines: string[], index: number) {
  const line = lines[index].trim()
  if (!line || line.length > 36 || lines[index - 1]?.trim()) return
  if (!/^[가-힣A-Za-z][가-힣A-Za-z0-9 ()&-]*$/.test(line)) return
  if (
    !/(?:개요|요약|목표|배경|현황|범위|사항|조건|기준|계획서?|순서|절차|과정|방법|위치|구현|근거|결과|원인|대응|이력|기록|할 일|작업|주의점|체크리스트)$/.test(
      line,
    )
  )
    return
  const next = lines[index + 1]?.trim() || lines[index + 2]?.trim()
  if (!next || heading(next)) return
  return line
}

// The preview keeps subsection order and never writes inferred headings to storage.
export function noteSections(body: string): NoteGroup[] {
  const groups = new Map<string, NoteGroup>()
  function group(name: string) {
    if (!groups.has(name)) groups.set(name, { title: name, entries: [] })
    return groups.get(name)!
  }
  const lines = body.split(/\r?\n/)
  let title = general
  let part: NotePart | undefined
  let previous: NoteEntry | undefined
  for (const [index, raw] of lines.entries()) {
    let text = raw.trim()
    const explicit = text.match(/^#{3,6}\s+(.+)$/)?.[1]
    const label = explicit ? undefined : heading(text)
    if (label) {
      title = label.title
      text = label.content
      previous = undefined
      part = undefined
      group(title)
    } else {
      const subtitle = explicit ?? (title === general ? plainSubtitle(lines, index) : undefined)
      if (subtitle) {
        part = { title: subtitle, entries: [] }
        const parent = group(title)
        parent.parts ??= []
        parent.parts.push(part)
        previous = undefined
        continue
      }
    }
    if (!text || /^[-*•]$/.test(text)) {
      previous = undefined
      continue
    }
    const bullet = /^[-*•]\s+/.test(text)
    const numbered = /^\d+[.)]\s+/.test(text)
    if (previous && !bullet && !numbered && (!previous.bullet || /^\s/.test(raw))) {
      previous.text += '\n' + text
      continue
    }
    previous = { text: bullet ? text.slice(2).trimStart() : text, bullet }
    const target = part ?? group(title)
    target.entries.push(previous)
  }
  // A standalone emphasized line can be a complete note rather than a section title.
  for (const [name, section] of groups) {
    if (
      section.entries.length ||
      section.parts?.length ||
      labels.has(name.replace(/\s/g, '')) ||
      name === '관련 링크'
    )
      continue
    group(general).entries.push({ text: name, bullet: false })
  }
  const order = new Set<string>([...noteTitles, ...groups.keys()])
  return [...order].flatMap((name) => {
    const section = groups.get(name)
    return section && (section.entries.length || section.parts?.length) ? [section] : []
  })
}
