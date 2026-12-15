import assert from 'node:assert/strict'
import { test } from 'node:test'
import { noteSections, noteTemplate } from '../apps/web/noteSections'

test('note headings map to the same section across old templates and inline labels', () => {
  const note = [
    '**결정과 이유**: 비동기 적용',
    '## 다음 할 일',
    '- 재검증',
    '## 진행 내용',
    '- API 반영',
    '  응답 형식은 유지함',
    '**검증 결과:** 단위 테스트 성공',
    '[검증 결과] 통합 테스트 성공',
    '다음 작업：배포 요청',
  ]
  const groups = noteSections(note.join('\r\n'))
  assert.deepEqual(
    groups.map((g) => [g.title, g.entries.map((e) => e.text)]),
    [
      ['진행 내용', ['API 반영\n응답 형식은 유지함']],
      ['결정 사항 및 이유', ['비동기 적용']],
      ['검증 결과', ['단위 테스트 성공', '통합 테스트 성공']],
      ['남은 작업', ['재검증', '배포 요청']],
    ],
  )
})

test('note preview preserves free text, custom sections and standalone emphasized notes', () => {
  const groups = noteSections('한 문단\n두 번째 줄\n\n새 문단\n## 참고 사항\n1. 하나\n2. 둘')
  assert.deepEqual(
    groups.map((g) => [g.title, g.entries.length]),
    [
      ['일반 메모', 2],
      ['참고 사항', 2],
    ],
  )
  assert.equal(groups[0].entries[0].text, '한 문단\n두 번째 줄')
  assert.equal(noteSections('**검토 요청 완료**')[0].entries[0].text, '검토 요청 완료')
})

test('empty template sections have no fabricated entries or counts', () => {
  assert.deepEqual(noteSections(noteTemplate), [])
  const sections = noteSections(noteTemplate.replace('- ', '- 한 건'))
  assert.deepEqual(sections, [{ title: '진행 내용', entries: [{ text: '한 건', bullet: true }] }])
})

test('a long plain note keeps its introduction and groups paragraphs under the original subtitles', () => {
  const intro = '테스트 · 요청 이력 | 진행 중.\n12/14 기준 · 확인 중'
  const sections = [
    ['확인한 내용과 지금 할 일', '로컬에서 검증했습니다.\n\n테스트 · 모두 통과했습니다.'],
    ['확인할 조건', '12/14 답변 | 같은 기준을 적용합니다.'],
    ['진행 순서', '1. 기준을 정합니다.\n2. 결과를 대조합니다.'],
    ['검증할 사례와 기대 결과', '정정 · 이전 요청도 조회됩니다.\n\n재전송 · 한 건만 남습니다.'],
    [
      '완료 기준',
      '커밋, Draft PR, 리뷰 미해결 정리, CI 결과\n\ndev DDL 적용 증빙과 앱 계정 저장, 재조회 결과\n\nHTTP E2E 결과와 Swagger 계약',
    ],
    ['웹 작업계획서', '/sample/output/example.html#t42'],
    ['기존 작업 기록과 근거', '2026-12-14 KST | 검증 대기'],
    ['현재 작업 위치', '개발 중입니다.'],
    ['완료한 구현', '등록을 지원합니다.'],
    ['검증 근거', '테스트를 통과했습니다.'],
    ['정책 답변을 받은 뒤 남은 작업', '1. 조건을 확인합니다.\n\n2. 재검증합니다.'],
  ]
  const body = [
    intro,
    ...sections.map(([title, text], i) => title + (i === 5 || i === 6 ? '\n' : '\n\n') + text),
  ].join('\n\n')
  const groups = noteSections(body)
  assert.equal(groups.length, 1)
  assert.equal(groups[0].title, '일반 메모')
  assert.deepEqual(groups[0].entries, [{ text: intro, bullet: false }])
  assert.deepEqual(
    groups[0].parts?.map((p) => p.title),
    sections.map(([title]) => title),
  )
  assert.deepEqual(
    groups[0].parts?.map((p) => p.entries.length),
    [2, 1, 2, 2, 3, 1, 1, 1, 1, 1, 2],
  )
  assert.deepEqual(
    groups[0].parts?.map((p) => p.entries.map((e) => e.text).join('\n')),
    sections.map(([, text]) => text.replaceAll('\n\n', '\n')),
  )
})

test('explicit subtitles stay within their section, retain repeats and end at the next section', () => {
  const groups = noteSections(
    '## 진행 내용\n작업 위치\n첫 문장\n### 메모 A\n- 첫째\n### 메모 A\n둘째\n## 검증 결과\n확인 완료',
  )
  assert.equal(groups[0].entries[0].text, '작업 위치\n첫 문장')
  assert.deepEqual(groups[0].parts, [
    { title: '메모 A', entries: [{ text: '첫째', bullet: true }] },
    { title: '메모 A', entries: [{ text: '둘째', bullet: false }] },
  ])
  assert.deepEqual(groups[1], { title: '검증 결과', entries: [{ text: '확인 완료', bullet: false }] })
  assert.equal(noteSections('이 문단에는\n작업 위치\n설명이 이어집니다.\n\n최종 결과')[0].parts, undefined)
})
