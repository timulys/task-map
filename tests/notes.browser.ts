import assert from 'node:assert/strict'
import type { Browser } from 'playwright'
import type { Item } from '../packages/shared/model'
import { launch, tool } from './helpers'

export async function verifyNotes(browser: Browser) {
  const server = await launch()
  const page = await browser.newPage({ viewport: { width: 1360, height: 850 } })
  page.setDefaultTimeout(5500)
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  const dialog = page.getByRole('dialog')
  const button = (name: string) => dialog.getByRole('button', { name, exact: true })
  const toggle = dialog.getByRole('button', { name: /관련 링크/ })
  const noteInput = dialog.getByRole('textbox', { name: '메모 및 결정 사항' })
  const body = dialog.getByRole('region', { name: '메모 및 결정 사항' })
  const section = (name: string) => body.getByRole('button', { name: new RegExp('^' + name) })
  const assertDefaults = async () => {
    assert.deepEqual(await body.locator('h4 span').allTextContents(), [
      '진행 내용',
      '결정 사항 및 이유',
      '검증 결과',
      '남은 작업',
    ])
    assert.deepEqual(
      await body
        .locator('h4 button')
        .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('aria-expanded'))),
      ['true', 'false', 'false', 'false'],
    )
    assert.equal(await body.locator('.note-entries:visible').count(), 1)
    assert.ok((await body.innerText()).includes('모바일에서 검색 결과'))
    assert.ok(!(await body.innerText()).includes('재현 절차'))
  }
  const linkField = dialog.getByPlaceholder('https://… (한 줄에 하나씩)')
  const capture = (name: string) => page.screenshot({ path: '.test-output/notes-' + name + '.png' })
  try {
    const writer = await server.connect('claude')
    const reader = await server.connect('codex')
    const project = await tool<Item>(writer, 'create_container', { kind: 'project', title: '서비스 개선' })
    const work = await tool<Item>(writer, 'create_container', {
      kind: 'work',
      title: '검색 품질 개선',
      parentId: project.id,
    })
    const links = [
      'https://example.org/report',
      'https://example.org/' + 'results/'.repeat(80),
      'https://example.org/logs',
    ]
    const note = [
      '## 진행 내용',
      '- 모바일에서 검색 결과가 중복으로 표시되는 조건을 확인했습니다.',
      '- 페이지를 넘길 때 같은 항목이 다시 추가되지 않도록 수정했습니다.',
      '',
      '## 결정과 이유',
      '상품명이 같은 다른 상품도 있어 고유 번호를 기준으로 중복을 제거했습니다.',
      '',
      '## 검증 결과',
      '- 같은 검색어로 다음 페이지를 열어 중복이 없는지 확인했습니다.',
      '- 이름이 같고 번호가 다른 두 상품이 모두 표시됐습니다.',
      '',
      '## 다음 할 일',
      '저속 네트워크 환경에서 [재현 절차](https://example.org/steps)를 다시 확인합니다.',
      '- [결과 보고서](' + links[0] + ')',
    ].join('\n')
    const draft = await tool<Item>(writer, 'capture_task', {
      title: '검색 결과 중복 표시 수정',
      parentId: work.id,
      note,
      links,
    })
    const task = await tool<Item>(writer, 'update_item', {
      id: draft.id,
      version: draft.version,
      status: 'doing',
      userConfirmed: true,
      assignee: 'Claude',
    })
    const read = async () => (await tool<{ item: Item }>(reader, 'get_item', { id: task.id })).item
    const open = async () => {
      await page.locator('.item-title, .card-name').filter({ hasText: task.title }).first().click()
      await body.waitFor()
      assert.equal(await toggle.getAttribute('aria-expanded'), 'false')
      assert.equal(await dialog.getByRole('link').count(), 0)
      assert.ok(!(await body.innerText()).includes('https://'))
    }
    await page.goto(server.url + '/#' + work.id)
    await open()
    await assertDefaults()
    assert.deepEqual(await body.locator('h4 small').allTextContents(), ['2건', '1건', '2건', '1건'])
    assert.ok(!(await body.innerText()).includes('결과 보고서'))
    assert.ok(await body.evaluate((el) => el.clientHeight > 200 && el.scrollHeight === el.clientHeight))
    assert.equal(await toggle.locator('span').innerText(), '4')
    await capture('desktop')
    await section('결정 사항 및 이유').click()
    await body.getByText(/상품명이 같은 다른 상품/).waitFor()
    await section('남은 작업').press('Enter')
    await body.getByText(/재현 절차/).waitFor()
    assert.equal(await body.locator('.note-entries:visible').count(), 3)
    await section('진행 내용').click()
    await section('결정 사항 및 이유').click()
    assert.equal(await body.locator('.note-entries:visible').count(), 1)
    assert.equal(await section('남은 작업').getAttribute('aria-expanded'), 'true')
    assert.equal(await toggle.getAttribute('aria-expanded'), 'false')
    await toggle.click()
    assert.equal(await dialog.getByRole('link').count(), 4)
    await dialog.getByRole('link').filter({ hasText: '결과 보고서' }).waitFor()
    assert.equal(await linkField.count(), 0)
    assert.equal(await dialog.getByRole('link').last().getAttribute('href'), 'https://example.org/steps')
    assert.equal(await dialog.getByRole('link').last().getAttribute('rel'), 'noreferrer')
    await toggle.click()
    await button('메모 편집').click()
    assert.equal(await noteInput.inputValue(), note)
    assert.ok(await noteInput.evaluate((el) => el.clientHeight >= 230))
    await button('미리보기').click()
    await assertDefaults()
    await button('저장').click()
    await dialog.waitFor({ state: 'hidden' })
    assert.deepEqual(await read(), task)
    await page.setViewportSize({ width: 390, height: 844 })
    await page.reload()
    await open()
    await assertDefaults()
    await capture('mobile')
    await section('검증 결과').click()
    await body.getByText(/이름이 같고 번호가/).waitFor()
    await section('검증 결과').click()
    await toggle.click()
    await dialog.getByRole('link').last().scrollIntoViewIfNeeded()
    assert.equal(await dialog.locator('.form-body').evaluate((el) => el.scrollWidth <= el.clientWidth), true)
    await capture('links')
    await button('링크 편집').click()
    assert.equal(await linkField.inputValue(), links.join('\n'))
    await linkField.fill('invalid address')
    await toggle.click()
    await button('저장').click()
    await dialog.getByRole('alert').waitFor()
    assert.equal(await linkField.inputValue(), 'invalid address')
    const revised = ['https://example.org/details']
    await linkField.fill(revised[0])
    await toggle.click()
    await button('메모 편집').click()
    await noteInput.fill(note + '\n\n검증 결과: 정상 동작 확인')
    await button('미리보기').click()
    await assertDefaults()
    assert.equal(await section('검증 결과').locator('small').innerText(), '3건')
    await section('검증 결과').click()
    await body.getByText('정상 동작 확인', { exact: true }).waitFor()
    await button('저장').click()
    await dialog.waitFor({ state: 'hidden' })
    const saved = await read()
    assert.deepEqual(saved.links, revised)
    assert.equal(saved.note, note + '\n\n검증 결과: 정상 동작 확인')
    await page.setViewportSize({ width: 1360, height: 850 })
    await page.getByRole('button', { name: '작업 추가', exact: true }).click()
    await button('양식 넣기').click()
    assert.match(
      await noteInput.inputValue(),
      /진행 내용[\s\S]*결정 사항 및 이유[\s\S]*검증 결과[\s\S]*남은 작업/,
    )
    await capture('template')
    await button('취소').click()
    await page.getByRole('button', { name: '작업 추가', exact: true }).click()
    const legacy =
      '원래의 배경 설명입니다.\n\n[참고 사항]\n기존 요청을 유지합니다.\n결정 사항: 문구 수정\n진행 상황: 확인 중'
    await noteInput.fill(legacy)
    await button('미리보기').click()
    await body.getByText('확인 중', { exact: true }).waitFor()
    await section('일반 메모').click()
    await body.getByText('원래의 배경 설명입니다.').waitFor()
    await section('참고 사항').click()
    await body.getByText('기존 요청을 유지합니다.').waitFor()
    await button('메모 편집').click()
    assert.equal(await noteInput.inputValue(), legacy)
    const detailed = [
      '검색 · 요청 이력 | 진행 중. 조건별로 검색 결과를 확인합니다.',
      '확인한 내용과 지금 할 일',
      '같은 검색어로 다음 페이지를 열어 결과를 비교했습니다.',
      '로컬 검증 · 중복된 항목이 없고, 기존 순서도 유지됩니다.',
      '확인할 조건',
      '12/14 답변 | 검색어가 바뀌면 첫 페이지로 돌아갑니다.',
      '진행 순서',
      '1. 검색어를 입력합니다.',
      '2. 다음 페이지를 열어 이전 페이지와 같은 항목이 있는지 확인합니다.',
      '검증할 사례와 기대 결과',
      '재전송 · 같은 요청을 다시 보내도 한 번만 표시합니다.',
      '완료 기준',
      '데스크톱과 모바일에서 모두 확인합니다.',
      '웹 작업계획서\n/sample/' + 'output/'.repeat(12) + 'test.html',
      '추가로 살펴볼 점',
      '검색어가 아주 긴 경우도 확인합니다.',
    ].join('\n\n')
    await noteInput.fill(detailed)
    await button('미리보기').click()
    await section('일반 메모').click()
    assert.deepEqual(await body.locator('h5 span').allTextContents(), [
      '확인한 내용과 지금 할 일',
      '확인할 조건',
      '진행 순서',
      '검증할 사례와 기대 결과',
      '완료 기준',
      '웹 작업계획서',
    ])
    assert.equal(await body.locator('.note-part-body:visible').count(), 1)
    assert.equal(await body.locator('.note-title').innerText(), '검색 · 요청 이력')
    assert.ok((await body.innerText()).includes('검색 · 요청 이력\n진행 중.'))
    assert.deepEqual(await body.locator('.note-line:visible strong').allTextContents(), [
      '검색 · 요청 이력',
      '로컬 검증',
    ])
    await body.screenshot({ path: '.test-output/notes-example.png' })
    await button('진행 순서').press('Enter')
    assert.equal(await body.locator('.note-part-body:visible').count(), 2)
    assert.deepEqual(await body.locator('.note-step:visible strong').allTextContents(), ['1.', '2.'])
    await button('모두 펼치기').click()
    assert.equal(await body.locator('.note-part-body:visible').count(), 6)
    await page.setViewportSize({ width: 390, height: 844 })
    assert.ok(await dialog.locator('.form-body').evaluate((el) => el.scrollWidth <= el.clientWidth))
    await button('모두 접기').click()
    assert.equal(await body.locator('.note-part-body:visible').count(), 0)
    await button('진행 순서').click()
    await body.screenshot({ path: '.test-output/notes-example-mobile.png' })
    await button('메모 편집').click()
    assert.equal(await noteInput.inputValue(), detailed)
    await noteInput.evaluate((el: HTMLTextAreaElement) => {
      const pos = el.value.indexOf('추가로 살펴볼 점')
      el.setSelectionRange(pos, pos)
    })
    await button('소제목').click()
    assert.equal(await noteInput.inputValue(), detailed.replace('추가로 살펴볼 점', '### 추가로 살펴볼 점'))
    await button('소제목').click()
    assert.equal(await noteInput.inputValue(), detailed)
    await button('소제목').click()
    await button('미리보기').click()
    await section('일반 메모').click()
    await button('추가로 살펴볼 점').click()
    await body.getByText('검색어가 아주 긴 경우도 확인합니다.').waitFor()
    await button('메모 편집').click()
    const planUrl = 'https://plans.example.test/work/#t42'
    const planNote = ['확인 중입니다.', '웹 작업계획서\n' + planUrl, '검증 근거\n테스트 통과', links[0]].join(
      '\n\n',
    )
    const planLink = dialog.getByRole('link', { name: '웹 작업계획서 열기' })
    await noteInput.fill(planNote)
    await button('미리보기').click()
    assert.equal(await toggle.getAttribute('aria-expanded'), 'false')
    assert.equal(await dialog.getByRole('link').count(), 1)
    assert.equal(await planLink.getAttribute('href'), planUrl)
    assert.equal(await planLink.getAttribute('rel'), 'noopener noreferrer')
    assert.equal(await section('일반 메모').getAttribute('aria-expanded'), 'false')
    assert.ok(await dialog.locator('.form-body').evaluate((el) => el.scrollWidth <= el.clientWidth))
    await dialog.locator('.note-block').screenshot({ path: '.test-output/notes-plan.png' })
    await page
      .context()
      .route('https://plans.example.test/**', (route) =>
        route.fulfill({ contentType: 'text/html', body: '<h1>Work plan</h1>' }),
      )
    const [tab] = await Promise.all([page.waitForEvent('popup'), planLink.click()])
    await tab.getByText('Work plan').waitFor({ timeout: 5500 })
    assert.equal(tab.url(), planUrl)
    assert.equal(await tab.evaluate(() => window.opener === null), true)
    await tab.close()
    await section('일반 메모').click()
    assert.ok(!(await body.innerText()).includes('웹 작업계획서'))
    await toggle.click()
    assert.equal(await dialog.locator('.link-content a').count(), 1)
    assert.equal(await dialog.locator('.link-content a').getAttribute('href'), links[0])
    await toggle.click()
    await button('메모 편집').click()
    assert.equal(await noteInput.inputValue(), planNote)
    await noteInput.fill('[웹 작업계획서](' + planUrl + ')\n웹 작업 계획서 ' + planUrl)
    await button('미리보기').click()
    assert.equal(await planLink.count(), 1)
    assert.equal(await body.count(), 0)
    await button('메모 편집').click()
    await noteInput.fill('웹 작업계획서\njavascript:void(0)')
    await button('미리보기').click()
    assert.equal(await planLink.count(), 0)
    await page.setViewportSize({ width: 1360, height: 850 })
    await button('취소').click()
    await tool(writer, 'update_item', {
      id: work.id,
      version: work.version,
      status: 'done',
      userConfirmed: true,
    })
    await page.locator('.completed-title').click()
    await dialog.locator('.related button').filter({ hasText: task.title }).click()
    await assertDefaults()
    assert.equal(await section('검증 결과').locator('small').innerText(), '3건')
    await section('검증 결과').click()
    await body.getByText('정상 동작 확인', { exact: true }).waitFor()
    assert.equal(await toggle.getAttribute('aria-expanded'), 'false')
    await toggle.click()
    assert.equal(await dialog.getByRole('link').count(), 3)
    assert.equal(await button('메모 편집').count(), 0)
    assert.equal(await button('링크 편집').count(), 0)
    assert.equal(await noteInput.count(), 0)
    assert.deepEqual(await read(), saved)
    assert.deepEqual(errors, [])
    console.log(
      'Notes: accordion defaults, counts, inferred and manual subtitles, nested controls, numbered steps, keyboard toggles, preview, references, edit and save, template, desktop/mobile, and archived read-only cards OK',
    )
  } catch (err) {
    await capture('failure')
    throw err
  } finally {
    await page.close()
    await server.stop()
  }
}
