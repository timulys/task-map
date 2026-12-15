import { chromium, type Page } from 'playwright'
import { mkdirSync, existsSync } from 'node:fs'
import assert from 'node:assert/strict'
import { launch, tool } from './helpers'
import { verifyNotes } from './notes.browser'
import type { Item, Snapshot } from '../packages/shared/model'

const app = await launch()
const browser = await chromium.launch({
  channel: existsSync('/Applications/Google Chrome.app') ? 'chrome' : undefined,
})
const out = '.test-output'
mkdirSync(out, { recursive: true })
const errors: string[] = []
function monitor(page: Page) {
  page.on('pageerror', (e) => errors.push(e.message))
  page.setDefaultTimeout(5200)
}
const page = await browser.newPage({ viewport: { width: 1360, height: 850 } })
monitor(page)
const click = (name: string) => page.getByRole('button', { name, exact: true }).first().click()
const input = page.locator('dialog input').first()
const state = async () => (await (await fetch(app.url + '/api/state')).json()) as Snapshot
const card = (name: string) => page.locator('.graph-card').filter({ hasText: name })
try {
  await page.goto(app.url)
  await page.getByRole('heading', { name: '첫 프로젝트를 만들어 보세요' }).waitFor()
  assert.equal(await page.locator('.graph-card, .projects .project, .row').count(), 0)
  await page.screenshot({ path: out + '/empty.png' })
  assert.equal((await state()).items.length, 0)
  await click('새 프로젝트')
  await input.fill('로컬 QA')
  await page.locator('dialog input').nth(1).fill('릴리스 점검')
  await page.getByRole('dialog').getByRole('button', { name: '프로젝트 만들기', exact: true }).click()
  await card('릴리스 점검').waitFor()
  assert.equal(await page.locator('.epic-fold').count(), 0)
  await click('작업 추가')
  await input.fill('마이그레이션')
  await page.getByLabel('담당자', { exact: true }).selectOption('나')
  assert.equal(await page.locator('.related-links textarea').count(), 0)
  await page.getByRole('button', { name: /관련 링크/ }).click()
  await page.getByPlaceholder('https://… (한 줄에 하나씩)').fill('https://example.org/note')
  await click('작업 만들기')
  await card('마이그레이션').click()
  await click('하위 작업 추가')
  await input.fill('경계값 테스트')
  await click('작업 만들기')
  await card('경계값 테스트').waitFor()
  await card('경계값 테스트').click()
  await page.getByLabel('상태', { exact: true }).selectOption({ label: '검증 대기' })
  await click('저장')
  await page.locator('dialog').waitFor({ state: 'hidden' })
  await card('경계값 테스트').getByText('검증 대기', { exact: true }).waitFor()
  await page.locator('.legend').getByText('검증 대기', { exact: true }).waitFor()
  assert.equal(
    (await state()).items.find((i) => i.title === '경계값 테스트')?.status,
    'awaiting_verification',
  )
  const claude = await app.connect('claude')
  const codex = await app.connect('codex')
  const proposal = await tool<Item>(claude, 'capture_task', {
    parentId: 2,
    title: '다음 스프린트',
    note: '미확정',
  })
  await card(proposal.title).waitFor()
  await page.waitForTimeout(450)
  await page.screenshot({ path: out + '/synced.png' })
  await click('목록')
  await page.locator('.row').filter({ hasText: '경계값 테스트' }).waitFor()
  await click('필터')
  await page.locator('.popover select').first().selectOption({ label: '검증 대기' })
  await page.locator('.popover button.primary').click()
  const waitingRows = page.locator('.row .badge.awaiting_verification')
  assert.deepEqual(await waitingRows.allTextContents(), ['검증 대기'])
  // The epic view preserves the path to the matching task, but hides unrelated siblings.
  assert.deepEqual(await page.locator('.row .item-title span').allTextContents(), [
    '마이그레이션',
    '경계값 테스트',
  ])
  await page.getByTitle('필터', { exact: true }).click()
  await click('초기화')
  await page.locator('.popover button.primary').click()
  await page.getByText('후보함', { exact: false }).first().click()
  await page.getByTitle('후보 폐기').click()
  await click('폐기됨')
  await click('복원')
  await click('검토 대기')
  await page.getByTitle('후보 확정').click()
  await page.getByText('검토할 항목이 없습니다.').waitFor()
  assert.equal((await state()).items.at(-1)?.status, 'todo')
  await click('전체 작업')
  await page.getByText(proposal.title, { exact: true }).click()
  page.once('dialog', (dialog) => dialog.dismiss())
  await click('작업 폐기')
  assert.equal((await state()).items.at(-1)?.status, 'todo')
  await click('메모 편집')
  await page.getByPlaceholder(/배경/).fill('저장하지 않은 메모')
  page.once('dialog', (dialog) => dialog.accept())
  await click('작업 폐기')
  await page.locator('dialog').waitFor({ state: 'hidden' })
  assert.equal((await state()).items.at(-1)?.status, 'discarded')
  await page.getByText('후보함', { exact: false }).first().click()
  await click('폐기됨')
  await click('복원')
  await click('검토 대기')
  await page.getByTitle('후보 확정').click()
  await page.getByText('검토할 항목이 없습니다.').waitFor()
  assert.equal((await state()).items.at(-1)?.note, proposal.note)
  await click('전체 작업')
  await click('필터')
  await page.locator('.popover select').nth(1).selectOption('나')
  await page.locator('.popover button.primary').click()
  assert.equal(await page.locator('.row').count(), 1)
  await page.getByText('마이그레이션', { exact: true }).click()
  assert.equal(await page.getByRole('button', { name: '작업 폐기' }).count(), 0)
  await page.getByPlaceholder(/배경/).fill('브라우저 입력')
  await tool<Item>(codex, 'update_item', { id: 3, version: 1, note: '세션에서 갱신' })
  await click('최신 버전 불러오기')
  await click('메모 편집')
  assert.equal(await page.getByPlaceholder(/배경/).inputValue(), '세션에서 갱신')
  await page.getByPlaceholder(/배경/).fill('세션에서 갱신 후 메모')
  await click('저장')
  await page.locator('dialog').waitFor({ state: 'hidden' })
  const back = await tool<{ item: Item }>(claude, 'get_item', { id: 3 })
  assert.equal(back.item.note, '세션에서 갱신 후 메모')
  assert.deepEqual(back.item.links, ['https://example.org/note'])
  await page.keyboard.press('Control+k')
  await input.fill('메모')
  await page.locator('.results button').first().click()
  await click('변경 이력 보기')
  await page.locator('.change').first().waitFor()
  await page.screenshot({ path: out + '/history.png' })
  await click('지도에서 보기')
  await card('경계값 테스트').waitFor()
  await page.locator('.fold').first().click()
  await card('경계값 테스트').waitFor({ state: 'hidden' })
  await page.locator('.fold').first().click()
  await card('경계값 테스트').waitFor()
  await click('활동 기록')
  assert.ok((await page.locator('.change').count()) >= 9)
  console.log(
    'Desktop: empty state, project, nested tasks, SSE, candidate review, conflict, history, links, filtering and search OK',
  )
  const mobile = await browser.newPage({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  })
  monitor(mobile)
  await mobile.goto(app.url)
  await mobile.locator('.row').first().waitFor()
  await mobile.locator('.row').getByText('검증 대기', { exact: true }).waitFor()
  await mobile.screenshot({ path: out + '/mobile.png' })
  assert.equal(await mobile.evaluate(() => document.documentElement.scrollWidth), 390)
  await mobile.getByText('경계값 테스트', { exact: true }).click()
  await mobile.locator('dialog').getByRole('button', { name: '닫기' }).first().click()
  await mobile.getByRole('button', { name: '마인드맵' }).click()
  await mobile.locator('.graph-card').first().waitFor()
  await mobile.getByLabel('사이드바 전환').click()
  await mobile.getByText('활동 기록').click()
  await mobile.locator('.change').first().waitFor()
  await page.locator('.works button').first().click()
  await click('에픽 완료')
  await page.getByText('미완료 작업 3개', { exact: false }).waitFor()
  await click('완료하고 활동 기록으로 이동')
  await page.locator('.completed-row').waitFor()
  await mobile.locator('.completed-row').waitFor()
  assert.equal(await page.locator('.works button').count(), 0)
  await page.screenshot({ path: out + '/completed.png' })
  await mobile.screenshot({ path: out + '/completed-mobile.png' })
  // Wait for the navigation handler to close the prior dialog before opening search.
  await Promise.all([
    page.evaluate(
      () =>
        new Promise<void>((resolve) =>
          window.addEventListener('hashchange', () => resolve(), { once: true }),
        ),
    ),
    click('전체 작업'),
  ])
  assert.equal(await page.locator('.row').count(), 0)
  await page.keyboard.press('Control+k')
  await input.fill('경계값 테스트')
  assert.equal(await page.locator('.results button').count(), 0)
  await page.keyboard.press('Escape')
  await click('활동 기록')
  await page.locator('.completed-title').click()
  await page.locator('.related button').first().click()
  assert.equal(await input.isDisabled(), true)
  await click('에픽 다시 열기')
  await card('경계값 테스트').waitFor()
  await mobile.locator('.completed-row').waitFor({ state: 'hidden' })
  for (const id of [4, 3, 5]) {
    const row = (await state()).items.find((i) => i.id === id)!
    await tool(codex, 'update_item', { id, version: row.version, status: 'done' })
  }
  await page
    .locator('.completed-row')
    .getByText(/자동 완료/)
    .waitFor()
  await mobile.locator('.completed-row').waitFor()
  await page.reload()
  await click('다시 열기')
  await card('경계값 테스트').waitFor()
  assert.equal(await page.locator('.graph-card.done').count(), 3)
  console.log('Epic archive, two screens, hidden children, history and reopening OK')
  // Reuse the reopened epic. #3 has child #4, #5 is an independent task.
  await click('그룹 추가')
  await input.fill('개발')
  await page.getByLabel('정렬 순서', { exact: true }).fill('1')
  await click('그룹 만들기')
  await card('개발').waitFor()
  const dev = (await state()).items.find((i) => i.title === '개발')!
  assert.equal(dev.kind, 'group')
  const qa = await tool<Item>(claude, 'create_container', {
    kind: 'group',
    parentId: 2,
    title: '배포 준비',
    sortOrder: 2,
  })
  await card('배포 준비').waitFor()
  await card('마이그레이션').click()
  const parentSelect = page.getByLabel('소속', { exact: true })
  const orderInput = page.getByLabel('정렬 순서', { exact: true })
  assert.equal(await parentSelect.locator('option[value="4"], option[value="3"]').count(), 0)
  await parentSelect.selectOption(String(dev.id))
  assert.equal(await orderInput.inputValue(), '')
  await orderInput.fill('15')
  await page.screenshot({ path: out + '/placement.png' })
  await click('저장')
  await page.locator('dialog').waitFor({ state: 'hidden' })
  const moved = await tool<{ item: Item; children: number[] }>(codex, 'get_item', { id: 3 })
  assert.equal(moved.item.parentId, dev.id)
  assert.equal(moved.item.sortOrder, 15)
  assert.equal(moved.item.note, back.item.note)
  assert.deepEqual(moved.item.links, back.item.links)
  assert.deepEqual(moved.children, [4])
  await card('개발').getByText('1/1 완료').waitFor()
  await page.getByLabel('개발 하위 작업 접기').click()
  await card('경계값 테스트').waitFor({ state: 'hidden' })
  await card('마이그레이션').waitFor({ state: 'hidden' })
  await page.getByLabel('개발 하위 작업 펼치기').click()
  await page.getByLabel('마이그레이션 하위 작업 펼치기').waitFor()
  assert.equal(await card('경계값 테스트').count(), 0)
  await page.getByLabel('마이그레이션 하위 작업 펼치기').click()
  await card('경계값 테스트').waitFor()
  await card('배포 준비').click()
  await page.locator('dialog').getByRole('button', { name: '그룹 추가' }).click()
  await input.fill('QA')
  await click('그룹 만들기')
  await card('QA').waitFor()
  const nested = (await state()).items.find((i) => i.title === 'QA')!
  assert.equal(nested.parentId, qa.id)
  const test = await tool<Item>(claude, 'capture_task', {
    title: '회귀 점검',
    parentId: nested.id,
    dependsOn: [4],
  })
  await tool(codex, 'update_item', {
    id: test.id,
    version: test.version,
    status: 'todo',
    userConfirmed: true,
  })
  await card('회귀 점검').getByText('선행 1').waitFor()
  await page.locator('.summary').getByText('67%').waitFor()
  await card('릴리스 점검').getByText('2/3 완료').waitFor()
  await page.waitForTimeout(420)
  await page.screenshot({ path: out + '/groups.png' })
  const beforeFold = await state()
  const map = page.locator('.graph')
  const epic = map.locator('.root-card')
  await page.getByLabel('개발 하위 작업 접기').click()
  await card('마이그레이션').waitFor({ state: 'hidden' })
  await epic.getByRole('button', { name: '릴리스 점검 전체 접기' }).click()
  await card('배포 준비').waitFor({ state: 'hidden' })
  await epic.getByRole('button', { name: '릴리스 점검 한 단계 펼치기' }).waitFor()
  assert.equal(await map.locator('.graph-card').count(), 1)
  assert.equal(await map.locator('.react-flow__edge, .empty-map').count(), 0)
  assert.equal(await page.locator('dialog').count(), 0)
  assert.equal(await epic.locator('.epic-fold').getAttribute('aria-expanded'), 'false')
  await epic.getByText('2/3 완료').waitFor()
  await page.locator('.summary').getByText('67%').waitFor()
  await page.waitForTimeout(350)
  await page.screenshot({ path: out + '/epic-folded.png' })
  async function expectFirstLevel(screen: Page) {
    await screen.locator('.root-card .epic-fold[aria-expanded="true"]').waitFor()
    await screen.getByLabel('개발 하위 작업 펼치기').waitFor()
    await screen.getByLabel('배포 준비 하위 작업 펼치기').waitFor()
    assert.deepEqual(
      (await screen.locator('.graph-card .card-name').allTextContents()).sort(),
      ['릴리스 점검', '개발', '배포 준비', '다음 스프린트'].sort(),
    )
    await screen.locator('.root-card').getByText('2/3 완료').waitFor()
    await screen.locator('.summary').getByText('67%').waitFor()
  }
  await click('한 단계 펼치기')
  await expectFirstLevel(page)
  await page.waitForTimeout(350)
  await page.screenshot({ path: out + '/epic-first-level.png' })
  await page.getByLabel('개발 하위 작업 펼치기').click()
  await page.getByLabel('마이그레이션 하위 작업 펼치기').waitFor()
  assert.equal(await card('경계값 테스트').count(), 0)
  assert.equal(await card('QA').count(), 0)
  await page.getByLabel('마이그레이션 하위 작업 펼치기').click()
  await card('경계값 테스트').waitFor()
  await page.getByLabel('배포 준비 하위 작업 펼치기').click()
  await page.getByLabel('QA 하위 작업 펼치기').waitFor()
  assert.equal(await card('회귀 점검').count(), 0)
  await page.getByLabel('QA 하위 작업 펼치기').click()
  await card('회귀 점검').waitFor()
  assert.equal(await map.locator('.graph-card').count(), 8)
  await click('전체 접기')
  await card('경계값 테스트').waitFor({ state: 'hidden' })
  await epic.getByRole('button', { name: '릴리스 점검 한 단계 펼치기' }).click()
  await expectFirstLevel(page)
  assert.deepEqual(await state(), beforeFold)
  console.log(
    'Epic fold: both controls reveal direct children only, with independent branches and unchanged progress and data',
  )
  await click('목록')
  await page.locator('.row.group').first().waitFor()
  assert.deepEqual(await page.locator('.row.group .item-title span').allTextContents(), [
    '개발',
    '배포 준비',
    'QA',
  ])
  await page.getByLabel('배포 준비 하위 작업 접기').click()
  await page.locator('.row').filter({ hasText: '회귀 점검' }).waitFor({ state: 'hidden' })
  await page.getByLabel('배포 준비 하위 작업 펼치기').click()
  await page.getByLabel('QA 하위 작업 펼치기').waitFor()
  assert.equal(await page.locator('.row').filter({ hasText: '회귀 점검' }).count(), 0)
  await page.locator('.row').filter({ hasText: '경계값 테스트' }).waitFor()
  await page.getByLabel('QA 하위 작업 펼치기').click()
  assert.equal(await page.locator('.row .prerequisites').innerText(), '선행 1')
  await page.locator('.item-title').filter({ hasText: '배포 준비' }).click()
  await orderInput.fill('0')
  await click('저장')
  await page.locator('dialog').waitFor({ state: 'hidden' })
  await page.reload()
  await page.locator('.row.group').first().waitFor()
  assert.deepEqual(await page.locator('.row.group .item-title span').allTextContents(), [
    '배포 준비',
    'QA',
    '개발',
  ])
  await page.screenshot({ path: out + '/group-list.png' })
  await page.locator('.item-title').filter({ hasText: '마이그레이션' }).click()
  await click('변경 이력 보기')
  await page.locator('.diff').filter({ hasText: '소속' }).getByText('소속', { exact: true }).waitFor()
  await page.keyboard.press('Escape')
  await mobile.goto(app.url + '/#2')
  await mobile.locator('.add-group').waitFor()
  await mobile.getByRole('button', { name: '목록', exact: true }).click()
  await mobile.locator('.row.group').first().waitFor()
  await mobile.screenshot({ path: out + '/groups-mobile.png' })
  assert.equal(await mobile.evaluate(() => document.documentElement.scrollWidth), 390)
  await mobile.locator('.item-title').filter({ hasText: '회귀 점검' }).click()
  assert.equal(await mobile.getByLabel('소속', { exact: true }).inputValue(), String(nested.id))
  assert.equal(await mobile.locator('dialog .dep-list input').first().isChecked(), true)
  assert.equal(await mobile.locator('dialog').evaluate((e) => e.scrollWidth <= e.clientWidth), true)
  console.log(
    'Hierarchy: group creation, nesting, web/MCP subtree move, order, folds, history, prerequisites and confirmed leaf scores OK',
  )
  await mobile.locator('dialog').getByRole('button', { name: '닫기' }).first().click()
  await mobile.getByRole('button', { name: '마인드맵', exact: true }).click()
  await mobile.getByRole('button', { name: '전체 접기', exact: true }).tap()
  await mobile.locator('.root-card .epic-fold[aria-expanded="false"]').waitFor()
  assert.equal(await mobile.locator('.graph-card').count(), 1)
  await mobile.waitForTimeout(350)
  await mobile.screenshot({ path: out + '/epic-folded-mobile.png' })
  assert.equal(await mobile.evaluate(() => document.documentElement.scrollWidth), 390)
  await mobile.getByRole('button', { name: '한 단계 펼치기', exact: true }).tap()
  await expectFirstLevel(mobile)
  await mobile.waitForTimeout(350)
  await mobile.screenshot({ path: out + '/epic-first-level-mobile.png' })
  await mobile.getByLabel('배포 준비 하위 작업 펼치기').tap()
  await mobile.getByLabel('QA 하위 작업 펼치기').waitFor()
  assert.equal(await mobile.locator('.graph-card').count(), 5)
  await mobile.getByLabel('QA 하위 작업 펼치기').tap()
  await mobile.locator('.graph-card').filter({ hasText: '회귀 점검' }).waitFor()
  await mobile.getByLabel('배포 준비 하위 작업 접기').tap()
  await mobile.getByLabel('배포 준비 하위 작업 펼치기').tap()
  await mobile.getByLabel('QA 하위 작업 펼치기').waitFor()
  assert.equal(await mobile.locator('.graph-card').count(), 5)
  await mobile.close()

  // A task with previously expanded children must follow the same rule as a group.
  const child = await tool<Item>(claude, 'capture_task', { parentId: test.id, title: '케이스 준비' })
  await tool(codex, 'update_item', {
    id: child.id,
    version: child.version,
    status: 'todo',
    userConfirmed: true,
  })
  await tool(claude, 'capture_task', { parentId: child.id, title: '추가 검토' })
  await page.locator('.row').filter({ hasText: '추가 검토' }).waitFor()
  const beforeToggles = await state()
  for (const view of ['목록', '마인드맵']) {
    if (view === '마인드맵') await click(view)
    const nodes = page.locator(view === '목록' ? '.row' : '.graph-card')
    const node = (title: string) => nodes.filter({ hasText: title })
    await node('추가 검토').waitFor()
    await page.getByLabel('개발 하위 작업 접기').click()
    for (let round = 0; round < 2; round++) {
      await page.getByLabel('회귀 점검 하위 작업 접기').click()
      await node('케이스 준비').waitFor({ state: 'hidden' })
      await page.getByLabel('회귀 점검 하위 작업 펼치기').click()
      await page.getByLabel('케이스 준비 하위 작업 펼치기').waitFor()
      assert.equal(await node('추가 검토').count(), 0)
      assert.equal(await node('마이그레이션').count(), 0)
      await node('다음 스프린트').waitFor()
      await page.getByLabel('케이스 준비 하위 작업 펼치기').click()
      await node('추가 검토').waitFor()
    }
  }
  assert.deepEqual(await state(), beforeToggles)
  console.log(
    'Repeated group and task toggles reveal only direct children in the map and list, keeping sibling folds and data intact',
  )
  assert.deepEqual(errors, [])
  console.log('Mobile: navigation, list, details and mind map OK')
  await verifyNotes(browser)
} catch (e) {
  await page.screenshot({ path: out + '/failure.png' })
  console.error(errors)
  throw e
} finally {
  await browser.close()
  await app.stop()
}
