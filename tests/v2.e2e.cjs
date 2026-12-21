const { desktopFixture } = require('./desktopFixture.cjs')
const {
  frontNotice,
  checkMirrorUnchanged,
  dragMemberAfter,
  editAndWaitForMirror,
  importAndWaitForMirror,
  readMirror,
  out,
  skipGuide,
} = require('./pageFixture.cjs')
const { report, run, launchDesktop } = desktopFixture('v2', { continuousFrames: true })
const path = require('node:path'),
  assert = require('node:assert/strict')

report.screenshots = []
let page
const nav = async (name) => {
  await page.getByRole('navigation').getByRole('button', { name, exact: true }).click()
  await page.waitForTimeout(120)
}
const card = (id) => page.locator(`[data-card-id="${id}"]`)
const row = (id) => page.locator(`[data-editor-row-id="${id}"]`)
async function shot(name) {
  await page.waitForTimeout(220)
  await page.screenshot({
    path: path.join(out, name + '.png'),
    fullPage: !(await page.locator('[data-slot=dialog-content]').count()),
    animations: 'disabled',
  })
  report.screenshots.push(name + '.png')
}
async function select(label, name) {
  await page.getByRole('combobox', { name: label, exact: true }).click()
  await page.getByRole('option', { name, exact: true }).click()
}
async function closeEditor() {
  const d = page.locator('[data-slot=dialog-content]')
  await d.getByRole('button', { name: '取消', exact: true }).click()
  if (await page.getByRole('alertdialog').count())
    await page.getByRole('alertdialog').getByRole('button', { name: '放弃更改', exact: true }).click()
  await d.waitFor({ state: 'hidden' })
}
async function undo(text) {
  const front = frontNotice(page)
  await front.hover()
  const target = page.locator('[data-sonner-toast]').filter({ hasText: text })
  return editAndWaitForMirror(page, () =>
    target.locator('button').filter({ hasText: '撤销' }).first().click(),
  )
}
const fixture = {
  words: {},
  groups: {},
  synonymSets: {
    stories: {
      id: 'stories',
      name: '（尤指《圣经》中耶稣所讲的）（道德或宗教）寓言 · 近义词',
      notes: '来源：Open English WordNet 2025 · sample\n义项：a short moral story\nDatamuse 词形关系支持。',
      wordIds: ['fable', 'parable', 'apologue'],
      createdAt: 20,
    },
    peace: {
      id: 'peace',
      name: '平静与安宁',
      notes: '比较使用场景',
      wordIds: ['calm', 'serene', 'tranquil'],
      createdAt: 19,
    },
  },
  stats: {},
}
const defs = {
  adapt: '适应；调整以适合新的环境',
  adopt: '采用；收养',
  adept: '熟练的；内行',
  lark: '云雀；嬉闹',
  lurk: '潜伏；埋伏',
  lard: '猪油',
  fable: '寓言；传说；虚构的故事；用小故事表达生活经验和教训。'.repeat(10),
  parable: '（尤指《圣经》中耶稣所讲的）（道德或宗教）寓言',
  apologue: '寓言；讽喻故事',
  calm: '平静的；使镇静',
  serene: '安宁的；平和的',
  tranquil: '宁静的；安定的',
  apple: '苹果',
  orange: '柑橘',
  pupil: '学生；瞳孔',
}
for (const [i, text] of Object.keys(defs).entries()) {
  const groupId = ['adapt', 'adopt', 'adept'].includes(text)
    ? 'shape-a'
    : ['lark', 'lurk', 'lard'].includes(text)
      ? 'shape-b'
      : text
  fixture.words[text] = {
    id: text,
    text,
    gloss: defs[text],
    phonetic: text === 'parable' ? '/ˈpærəbəl/' : undefined,
    meanings: [{ pos: text === 'parable' ? 'n.' : '', en: 'meaning of ' + text, zh: defs[text] }],
    source: 'manual',
    groupId,
    addedAt: i + 1,
  }
  fixture.groups[groupId] ??= { id: groupId, wordIds: [], manual: false, createdAt: i + 1 }
  fixture.groups[groupId].wordIds.push(text)
  fixture.stats[text] = {
    level: i % 6,
    correct: 3,
    wrong: 0,
    lastSeen: Date.now() - 86400000,
    dueAt: Date.now() + 86400000,
  }
}
async function reset(data = fixture) {
  await nav('设置与备份')
  await importAndWaitForMirror(page, 'synthetic-v2.json', data)
  await nav('录入与管理词汇')
  await page.getByRole('button', { name: '瀑布流视图', exact: true }).click()
}
async function saveEditor(dialog, name) {
  const saved = await editAndWaitForMirror(page, () =>
    dialog.getByRole('button', { name, exact: true }).click(),
  )
  await dialog.waitFor({ state: 'hidden' })
  return saved
}
async function safeDrag(source, target, sp, kind, inspect) {
  // Pin the controls first, then keep both grab points below them. Native
  // auto-scroll otherwise scrolls a whole card behind the sticky controls.
  await page.evaluate(() => window.scrollTo(0, 300))
  await page.waitForTimeout(320)
  const a = await source.boundingBox(),
    b = await target.boundingBox(),
    h = await page.locator('.management-sticky').evaluate((el) => el.getBoundingClientRect().height),
    scroll = await page.evaluate(() => scrollY)
  const targetY = Math.min(60, b.height / 2)
  await page.evaluate(
    (y) => window.scrollTo(0, y),
    Math.max(0, Math.min(a.y + sp.y, b.y + targetY) + scroll - h - 70),
  )
  await page.waitForTimeout(320)
  const box = await source.boundingBox()
  assert.ok(
    await page.evaluate(
      ({ x, y }) => !!document.elementFromPoint(x, y)?.closest('[data-card-id],[data-drag-word]'),
      { x: box.x + sp.x, y: box.y + sp.y },
    ),
    'drag starts on visible content below pinned controls',
  )
  const dest = await target.boundingBox(),
    sx = box.x + sp.x,
    sy = box.y + sp.y,
    ty = dest.y + targetY
  const move = async (fraction) => {
    const x = dest.x + dest.width * fraction
    await page.mouse.move(x, ty)
    await page.mouse.move(x + 1, ty)
  }
  await page.mouse.move(sx, sy)
  await page.mouse.down()
  try {
    await page.mouse.move(sx + 12, sy, { steps: 3 })
    await move(kind === 'custom' ? 0.88 : 0.12)
    if (kind === 'synonym') await move(0.6)
    await target.locator(`[data-drop-overlay][data-active-kind="${kind}"]`).waitFor({ timeout: 5000 })
    // Even an expanded undo stack cannot intercept a drop on the bottom row.
    assert.equal(await page.locator('[data-sonner-toast]:visible').count(), 0)
    await inspect?.({ move, dest, ty })
  } finally {
    await page.mouse.up()
  }
  await page.locator('[data-drop-overlay]').waitFor({ state: 'detached' })
}
async function dragCard(source, target, kind = 'shape', inspect) {
  await safeDrag(card(source), card(target), { x: 30, y: 8 }, kind, inspect)
}
async function dragWord(word, target, kind = 'shape', inspect) {
  await safeDrag(
    page.locator(`[data-drag-word="${word}"]`).first(),
    card(target),
    { x: 25, y: 15 },
    kind,
    inspect,
  )
}

async function checkWordEditing() {
  await page.locator('nav[aria-label=主导航]').waitFor()
  await skipGuide(page)
  await page.setViewportSize({ width: 1920, height: 1100 })
  await reset()
  assert.equal(await page.locator('[data-card-kind=custom]').count(), 0)
  assert.equal(await card('stories').getByRole('heading').count(), 0)
  assert.equal(await card('peace').getByRole('heading').textContent(), '平静与安宁')
  assert.equal((await readMirror(page)).words.parable.gloss, defs.parable)
  assert.equal(
    await card('stories')
      .getByText(/来源：Open English/)
      .count(),
    0,
  )
  assert.equal(
    await card('stories').locator('[data-management-word]').getByText('近义组', { exact: true }).count(),
    0,
  )
  for (const id of ['shape-a', 'stories']) {
    assert.equal(await card(id).getByRole('combobox').count(), 0)
    assert.equal(
      await card(id)
        .getByRole('button', { name: /删除|归组|移出/ })
        .count(),
      0,
    )
    assert.ok(
      (await card(id)
        .getByRole('img', { name: /熟练度/ })
        .count()) > 0,
    )
  }
  assert.equal(await page.getByRole('button', { name: '自定义组', exact: true }).count(), 1)
  await shot('01-v2-cards-light')
  report.checks.push(
    'Concise cards: one type tag, readonly five dots, only pencil edit, no provenance; legacy synonym title cleaned without rewriting definitions',
  )

  const short = page.locator('[data-management-word=adopt]').first(),
    long = page.locator('[data-management-word=fable]').first()
  assert.equal(await short.getByRole('button', { name: '展开释义', exact: true }).count(), 0)
  await long.locator('.gloss-text').click()
  await page.waitForTimeout(230)
  const expanded = await long.locator('[data-expanded=true]').boundingBox()
  assert.ok(expanded.height > 48)
  await long.getByRole('button', { name: '收起释义', exact: true }).click()
  await page.waitForTimeout(230)
  assert.ok((await long.locator('[data-expanded=false]').boundingBox()).height === 48)
  await page.getByRole('button', { name: '列表视图', exact: true }).click()
  assert.equal(await page.locator('[data-management-word]').count(), 15)
  await select('排序方式', 'A → Z')
  assert.equal(
    await page.locator('[data-management-word]').first().getAttribute('data-management-word'),
    'adapt',
  )
  await select('排序方式', '添加时间：早 → 晚')
  const sort = page.getByRole('combobox', { name: '排序方式', exact: true })
  assert.ok(await sort.evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
  assert.equal(
    await page
      .locator('[data-management-word=fable]')
      .getByRole('button', { name: '展开释义', exact: true })
      .count(),
    1,
  )
  await shot('02-v2-list-light')
  report.checks.push(
    'Card and list glosses collapse to at most two lines; toggles only on measured overflow; unique list and sort label fit',
  )

  await page.getByRole('button', { name: '编辑 pupil', exact: true }).click()
  const dialog = page.locator('[data-slot=dialog-content]')
  await dialog.getByLabel('编辑 pupil 的中文释义', { exact: true }).fill('学生；瞳孔；新修改')
  await dialog.getByRole('button', { name: /调整 pupil 的熟练度/ }).click()
  const slider = page.getByRole('slider', { name: 'pupil 的熟练度', exact: true })
  await slider.press('Home')
  await slider.press('ArrowRight')
  await slider.press('ArrowRight')
  await slider.press('ArrowRight')
  assert.equal(await slider.getAttribute('aria-valuetext'), '3 级，基本掌握')
  await page.keyboard.press('Escape')
  let saved = await saveEditor(dialog, '保存词条')
  assert.equal(saved.words.pupil.gloss, '学生；瞳孔；新修改')
  assert.equal(saved.stats.pupil.level, 3)
  assert.equal(saved.stats.pupil.correct, 3)
  assert.deepEqual(saved.words.pupil.meanings, fixture.words.pupil.meanings)
  report.checks.push(
    'An isolated word edits without requiring a second member; animated five-dot slider stages and saves mastery without fabricating practice',
  )

  await page.getByRole('button', { name: '瀑布流视图', exact: true }).click()
  await card('pupil').getByRole('button', { name: '编辑 pupil', exact: true }).click()
  await dialog.getByRole('button', { name: '添加成员', exact: true }).click()
  await dialog.getByRole('button', { name: '添加 orange', exact: true }).click()
  await dialog.getByRole('radio', { name: /形近组/ }).click()
  saved = await saveEditor(dialog, '保存并成组')
  assert.equal(saved.words.pupil.groupId, saved.words.orange.groupId)
  assert.equal(saved.groups[saved.words.pupil.groupId].wordIds.length, 2)
  report.checks.push(
    'Direct isolated-word editor adds another isolated word and forms the chosen group without a preliminary empty group',
  )
}

async function checkGroupMoves() {
  await reset()
  let saved = await editAndWaitForMirror(page, () => dragWord('adapt', 'shape-b'))
  assert.deepEqual(saved.groups['shape-a'].wordIds, ['adopt', 'adept'])
  assert.equal(saved.groups['shape-b'].wordIds.length, 4)
  assert.equal(saved.words.adapt.groupId, 'shape-b')
  await card('shape-b').locator('button[data-edit-hint]').waitFor()
  assert.deepEqual((await undo('已加入形近组')).groups['shape-a'].wordIds, fixture.groups['shape-a'].wordIds)
  saved = await editAndWaitForMirror(page, () => dragCard('shape-a', 'shape-b'))
  assert.ok(!saved.groups['shape-a'])
  assert.equal(saved.groups['shape-b'].wordIds.length, 6)
  await undo('已合并为形近组')
  report.checks.push(
    'Real mouse word drag moves only that member; card-header drag merges whole same-type cards; undo restores original order and memberships',
  )

  await reset()
  saved = await editAndWaitForMirror(page, () => dragWord('orange', 'shape-a'))
  assert.equal(saved.words.orange.groupId, 'shape-a')
  assert.equal(saved.groups['shape-a'].wordIds.length, 4)
  assert.equal(Object.keys(saved.customSets).length, 0)
  await undo('已加入形近组')
  saved = await editAndWaitForMirror(page, () => dragWord('orange', 'pupil', 'custom'))
  const created = Object.values(saved.customSets).find((g) => g.wordIds.includes('orange'))
  assert.equal(created.pendingTypeChoice, undefined)
  assert.equal(await card(created.id).getByText('归为什么类型？').count(), 0)
  await card(created.id).getByRole('button', { name: /^编辑/ }).click()
  const dialog = page.locator('[data-slot=dialog-content]')
  await dialog.getByRole('radio', { name: /近义组/ }).click()
  // Reload immediately so this case also exercises the exit flush before the debounce.
  const restarted = await editAndWaitForMirror(page, async () => {
    await dialog.getByRole('button', { name: '保存修改', exact: true }).click()
    await dialog.waitFor({ state: 'hidden' })
    await page.reload()
    await nav('录入与管理词汇')
  })
  assert.deepEqual(restarted.synonymSets[created.id].wordIds, ['pupil', 'orange'])
  report.checks.push(
    'Two isolated words take the selected type directly; the pencil still changes the type and the edited group survives restart',
  )
}

async function checkOverlappingGroups() {
  const customSets = {
    first: { id: 'first', name: '本周', notes: '保留', wordIds: ['orange', 'pupil'], createdAt: 300 },
    second: { id: 'second', name: '课文', notes: '', wordIds: ['adopt', 'lark'], createdAt: 301 },
  }
  await reset({ ...fixture, customSets })
  const multi = await editAndWaitForMirror(page, () => dragWord('orange', 'second', 'custom'))
  assert.deepEqual(multi.customSets.first, customSets.first)
  assert.deepEqual(multi.customSets.second.wordIds, ['adopt', 'lark', 'orange'])
  await page.reload()
  await nav('录入与管理词汇')
  await page.getByRole('button', { name: '瀑布流视图', exact: true }).click()
  await card('first').locator('[data-management-word=orange]').waitFor()
  await card('second').locator('[data-management-word=orange]').waitFor()
  await shot('overlapping-custom')
  await page.getByRole('button', { name: '列表视图', exact: true }).click()
  assert.equal(await page.locator('[data-management-word=orange]').count(), 1)
  report.checks.push('A real drag adds a second custom membership. Reload keeps both cards and a single list row.')

  await reset()
  let saved = await editAndWaitForMirror(page, () => dragWord('adapt', 'stories', 'synonym'))
  assert.deepEqual(saved.groups['shape-a'].wordIds, fixture.groups['shape-a'].wordIds)
  assert.deepEqual(saved.synonymSets.stories.wordIds, [...fixture.synonymSets.stories.wordIds, 'adapt'])
  assert.equal(await page.locator('[data-management-word=adapt]').count(), 2)
  assert.equal(Object.keys(saved.customSets).length, 0)
  await page.getByRole('button', { name: '列表视图', exact: true }).click()
  assert.equal(await page.locator('[data-management-word=adapt]').count(), 1)
  await page.getByRole('button', { name: '搜索词库', exact: true }).click()
  await page.getByRole('textbox', { name: '搜索关键词' }).fill('寓言')
  const dual = page.getByRole('dialog').getByRole('button', { name: /adapt/ })
  assert.match(await dual.textContent(), /形近组.*近义组 · 寓言/)
  await dual.click()
  await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === '录入英文单词')
  report.checks.push(
    'Dragging a word between relation types keeps both cards, with a single list row and both groups visible in search',
  )

  await reset()
  saved = await editAndWaitForMirror(page, () => dragCard('shape-a', 'stories', 'synonym'))
  assert.equal(saved.synonymSets.stories.wordIds.length, 6)
  assert.equal(saved.synonymSets.stories.pendingTypeChoice, undefined)
  assert.ok(!saved.groups['shape-a'])
  assert.equal(Object.keys(saved.customSets).length, 0)
  assert.equal(Object.keys(saved.words).length, 15)
  assert.deepEqual(saved.stats, fixture.stats)
  await shot('03-v2-direct-merge')
  report.checks.push(
    'Cross-type card merge commits the selected final type directly and preserves word and learning data',
  )
}

async function checkDropZonesAndCancellation() {
  const scenarios = structuredClone(fixture)
  const words = {
    heretic: ['异端者', 'spelling-example'],
    hermetic: ['密封的', 'spelling-example'],
    dissident: ['持异议者', 'dissident'],
    fatal: ['致命的', 'fatal'],
    lethal: ['致死的', 'lethal'],
    leather: ['皮革', 'leather'],
  }
  for (const [n, [text, [gloss, groupId]]] of Object.entries(words).entries()) {
    scenarios.words[text] = {
      id: text,
      text,
      gloss,
      meanings: [],
      source: 'manual',
      groupId,
      addedAt: 100 + n,
    }
    scenarios.groups[groupId] ??= { id: groupId, wordIds: [], manual: false, createdAt: 100 + n }
    scenarios.groups[groupId].wordIds.push(text)
  }
  scenarios.synonymSets['meaning-example'] = {
    id: 'meaning-example',
    name: '致命',
    notes: '按义项复习',
    wordIds: ['fatal', 'lethal'],
    createdAt: 104,
  }
  await reset(scenarios)
  let saved = await editAndWaitForMirror(page, () =>
    dragWord('heretic', 'dissident', 'synonym', async ({ move, dest }) => {
      const overlay = card('dissident').locator('[data-drop-overlay]')
      assert.deepEqual(
        await overlay
          .locator('[data-drop-zone]')
          .evaluateAll((zones) => zones.map((z) => z.dataset.dropZone)),
        ['shape', 'synonym', 'custom'],
      )
      for (const [fraction, kind] of [
        [0.12, 'shape'],
        [0.46, 'shape'],
        [0.6, 'synonym'],
        [0.9, 'custom'],
        [0.65, 'custom'],
        [0.4, 'synonym'],
      ]) {
        await move(fraction)
        await page.waitForFunction((kind) => {
          const grid = document.querySelector('.drop-zone-grid'),
            zones = [...grid.children],
            width = grid.getBoundingClientRect().width
          return (
            grid.parentElement.dataset.activeKind === kind &&
            zones.every(
              (zone) =>
                Math.abs(
                  zone.getBoundingClientRect().width / width - (zone.dataset.dropZone === kind ? 0.5 : 0.25),
                ) < 0.005,
            )
          )
        }, kind)
        const bounds = await card('dissident').boundingBox()
        assert.equal(bounds.width, dest.width)
        assert.equal(bounds.height, dest.height)
      }
      // The overlay shows only the three zones; no hint text sits over the card.
      assert.equal(await overlay.locator('.drop-zone-preview').count(), 0)
      await page.screenshot({ path: path.join(out, '03-drop-zones.png'), animations: 'disabled' })
      report.screenshots.push('03-drop-zones.png')
    }),
  )
  assert.deepEqual(saved.groups['spelling-example'].wordIds, ['heretic', 'hermetic'])
  assert.ok(
    Object.values(saved.synonymSets).some(
      (g) => JSON.stringify(g.wordIds) === JSON.stringify(['dissident', 'heretic']),
    ),
  )
  saved = await editAndWaitForMirror(page, () => dragWord('lethal', 'leather', 'shape'))
  assert.deepEqual(saved.synonymSets['meaning-example'], scenarios.synonymSets['meaning-example'])
  assert.deepEqual(saved.groups[saved.words.lethal.groupId].wordIds, ['leather', 'lethal'])
  const origin = card('spelling-example')
  const heretic = origin.locator('[data-drag-word="heretic"]')
  for (const [source, start] of [
    [origin, { x: 30, y: 8 }],
    [heretic, { x: 25, y: 15 }],
  ]) {
    await page.evaluate(() => {
      window._selfDropNotices = []
      window._selfDropObserver = new MutationObserver((records) => {
        for (const record of records)
          for (const node of record.addedNodes) {
            if (
              node instanceof Element &&
              (node.matches('[data-sonner-toast]') || node.querySelector('[data-sonner-toast]'))
            )
              window._selfDropNotices.push(node.textContent)
          }
      })
      window._selfDropObserver.observe(document.body, { subtree: true, childList: true })
    })
    await safeDrag(source, card('orange'), start, 'synonym', async () => {
      const box = await origin.boundingBox()
      await page.mouse.move(box.x + 26, box.y + 28)
      await page.mouse.move(box.x + 27, box.y + 28)
      await page.locator('[data-drop-overlay]').waitFor({ state: 'detached' })
      assert.equal(await origin.locator('[data-drop-overlay]').count(), 0)
      assert.equal(await page.getByText('松开移出本组', { exact: true }).isVisible(), false)
    })
    await checkMirrorUnchanged(page, saved)
    assert.deepEqual(
      await page.evaluate(() => {
        window._selfDropObserver.disconnect()
        return window._selfDropNotices
      }),
      [],
    )
  }
  await dragWord('hermetic', 'orange', 'synonym', async () => {
    await page.keyboard.press('Escape')
    await page.locator('[data-drop-overlay]').waitFor({ state: 'detached' })
  })
  await checkMirrorUnchanged(page, saved)
  const afterSidebar = await editAndWaitForMirror(page, () =>
    dragWord('hermetic', 'orange', 'synonym', async () => {
      await page.mouse.move(44, 83)
      await page.mouse.move(45, 84)
      await page.locator('[data-drop-overlay]').waitFor({ state: 'detached' })
      await page.getByText('松开移出本组', { exact: true }).waitFor()
      await checkMirrorUnchanged(page, saved)
    }),
  )
  assert.deepEqual(afterSidebar.groups['spelling-example'].wordIds, ['heretic'])
  assert.deepEqual(afterSidebar.synonymSets, saved.synonymSets)
  report.checks.push(
    'Real mouse drops keep both polysemy examples intact; the overlay is stable, Escape and returning a card or member to its source cancel silently, and margin drops detach only the source membership',
  )
}

async function waitForEdgeScroll(before, delta) {
  // Sample the existing animation-frame wait. An idle pointer must not need extra drag events.
  const probe = await page.evaluateHandle(
    ({ before, delta }) => ({ before, delta, frames: 0, longestGap: 0, last: performance.now() }),
    { before, delta },
  )
  try {
    await page.waitForFunction(
      (sample) => {
        const now = performance.now()
        sample.frames++
        sample.longestGap = Math.max(sample.longestGap, now - sample.last)
        sample.last = now
        const target = sample.before + sample.delta
        return sample.delta > 0 ? scrollY >= target : scrollY <= target
      },
      probe,
      { timeout: 5000 },
    )
  } catch (error) {
    report.edgeScrollFailure = await probe
      .evaluate(({ before, delta, frames, longestGap, last }) => ({
        before,
        delta,
        scrollY,
        frames,
        longestGapMs: Math.round(Math.max(longestGap, performance.now() - last)),
        visibility: document.visibilityState,
        focused: document.hasFocus(),
        overlay: !!document.querySelector('[data-drop-overlay]'),
      }))
      .catch(() => null)
    throw error
  } finally {
    await probe.dispose()
  }
}

async function checkEdgeScrolling() {
  const tall = structuredClone(fixture)
  const members = Array.from({ length: 24 }, (_, i) => 'member' + i)
  for (const [i, id] of members.entries()) {
    tall.words[id] = {
      id,
      text: id,
      gloss: '长卡片释义',
      meanings: [],
      source: 'manual',
      groupId: id,
      addedAt: 400 + i,
    }
    tall.groups[id] = { id, wordIds: [id], manual: false, createdAt: 400 + i }
  }
  tall.synonymSets.tall = { id: 'tall', name: '长卡片', notes: '', wordIds: members, createdAt: 400 }
  tall.words.pupil.addedAt = 399
  await page.setViewportSize({ width: 1440, height: 760 })
  await reset(tall)
  await nav('设置与备份')
  await page.getByRole('button', { name: /^深色 / }).click()
  await nav('录入与管理词汇')
  const persistedTall = await editAndWaitForMirror(page, () =>
    dragWord('pupil', 'tall', 'synonym', async ({ dest }) => {
      const overlay = card('tall').locator('[data-drop-overlay]')
      const { height } = page.viewportSize()
      const x = dest.x + dest.width * 0.6
      const before = await page.evaluate(() => scrollY)
      assert.ok(await overlay.evaluate((el) => el.getBoundingClientRect().height > innerHeight * 1.5))
      await page.mouse.move(x, height - 42)
      await page.mouse.move(x + 1, height - 42)
      await waitForEdgeScroll(before, 20)
      const geometry = await overlay.evaluate((el) => {
        const top = document.querySelector('.management-sticky-inner').getBoundingClientRect().bottom
        const bounds = el.getBoundingClientRect()
        const labels = [...el.querySelectorAll('.drop-zone-label')].map((label) => {
          const rect = label.getBoundingClientRect()
          return {
            top: rect.top,
            bottom: rect.bottom,
            color: getComputedStyle(label.querySelector('svg')).color,
          }
        })
        const corners = [...el.querySelectorAll('.drop-zone')].map((zone) => {
          const frame = getComputedStyle(zone, '::before')
          return [frame.top, frame.borderRadius]
        })
        return {
          top: Math.max(0, top, bounds.top),
          bottom: Math.min(innerHeight, bounds.bottom),
          labels,
          corners,
          opacity: getComputedStyle(el).backgroundColor,
        }
      })
      assert.ok(
        geometry.labels.every(
          (label) => label.top >= geometry.top - 1 && label.bottom <= geometry.bottom + 1,
        ),
        JSON.stringify(geometry),
      )
      assert.equal(geometry.labels[0].color, geometry.labels[2].color)
      assert.notEqual(geometry.labels[1].color, geometry.labels[0].color)
      assert.deepEqual(geometry.corners, [
        ['4px', '12px'],
        ['4px', '12px'],
        ['4px', '12px'],
      ])
      assert.match(geometry.opacity, /0\.61\)$/)
      await page.mouse.move(x, 420)
      await page.mouse.move(x + 1, 420)
      const paused = await page.evaluate(() => scrollY)
      await page.waitForTimeout(220)
      assert.ok(Math.abs((await page.evaluate(() => scrollY)) - paused) <= 1)
      await page.screenshot({ path: path.join(out, '04-drop-zones-long-dark.png'), animations: 'disabled' })
      report.screenshots.push('04-drop-zones-long-dark.png')
      await page.mouse.move(x, 42)
      await page.mouse.move(x + 1, 42)
      await waitForEdgeScroll(paused, -15)
      await page.mouse.move(x, 480)
      await page.mouse.move(x + 1, 480)
      await overlay.locator('[data-selected=true][data-drop-zone=synonym]').waitFor({ timeout: 5000 })
    }),
  )
  assert.deepEqual(persistedTall.synonymSets.tall.wordIds, [...members, 'pupil'])
  const stopped = await page.evaluate(() => scrollY)
  await page.waitForTimeout(200)
  assert.ok(Math.abs((await page.evaluate(() => scrollY)) - stopped) <= 1)
  await nav('设置与备份')
  await page.getByRole('button', { name: /^浅色 / }).click()
  await page.setViewportSize({ width: 1920, height: 1100 })
  report.checks.push(
    'Holding a drag still scrolls down or up near the edges; long-card labels and selected accent stay inside the visible area and the selected drop commits',
  )
}

async function checkMemberEditing(app) {
  await reset()
  await card('stories').getByRole('button', { name: '编辑 近义组 · 寓言', exact: true }).click()
  const dialog = page.locator('[data-slot=dialog-content]')
  await row('fable')
    .getByRole('button', { name: /排序，或按上下方向键调整/ })
    .press('ArrowDown')
  assert.equal(
    await dialog.locator('[data-editor-row-id]').first().getAttribute('data-editor-row-id'),
    'parable',
  )
  await row('parable').getByRole('button', { name: '编辑词条', exact: false }).click()
  await dialog.getByLabel('编辑 parable 的用法笔记', { exact: true }).fill('比较寓意与使用场景')
  await shot('04-v2-editor-light')
  const saved = await saveEditor(dialog, '保存修改')
  assert.deepEqual(saved.synonymSets.stories.wordIds, ['parable', 'fable', 'apologue'])
  assert.equal(saved.words.parable.usageNote, '比较寓意与使用场景')
  await card('stories').getByRole('button', { name: '编辑 近义组 · 寓言', exact: true }).click()
  const grip = row('parable').getByRole('button', { name: /排序，或按上下方向键调整/ })
  await dragMemberAfter(page, grip, row('apologue'))
  assert.deepEqual((await saveEditor(dialog, '保存修改')).synonymSets.stories.wordIds, [
    'fable',
    'apologue',
    'parable',
  ])
  report.checks.push(
    'One editor saves group and word edits together; keyboard reorder and an immediate handle drag persist in card order',
  )

  await card('stories').getByRole('button', { name: '编辑 近义组 · 寓言', exact: true }).click()
  const menu = row('fable').getByRole('button', { name: '管理「fable」的成员操作', exact: true })
  const popover = page.locator('[data-slot=popover-content]')
  const original = await readMirror(page)
  assert.ok(original.synonymSets.stories.wordIds.includes('fable'))
  await menu.click()
  await popover.getByRole('button', { name: /^移出本组/ }).click()
  await checkMirrorUnchanged(page, original)
  const kicked = await editAndWaitForMirror(page, () =>
    popover.getByRole('button', { name: '移出本组', exact: true }).click(),
  )
  assert.ok(!kicked.synonymSets.stories.wordIds.includes('fable'))
  assert.ok(kicked.words.fable)
  const restored = await undo('从「近义组 · 寓言」移出')
  assert.ok(restored.synonymSets.stories.wordIds.includes('fable'))
  assert.ok(restored.words.fable)
  await menu.click()
  await popover.getByRole('button', { name: /^删除单词/ }).click()
  await checkMirrorUnchanged(page, restored)
  const deleted = await editAndWaitForMirror(page, () =>
    popover.getByRole('button', { name: '删除单词', exact: true }).click(),
  )
  assert.ok(!deleted.words.fable)
  assert.ok((await undo('删除「fable」')).words.fable)
  await closeEditor()
  report.checks.push(
    'Circle-minus menu distinguishes kick and global delete, requires a second confirmation, and snackbar undo works inside the editor',
  )

  await card('stories').getByRole('button', { name: '编辑 近义组 · 寓言', exact: true }).click()
  await dialog.getByRole('textbox', { name: /组名/ }).fill('尚未保存的组名')
  await app.evaluate(({ dialog, BrowserWindow }) => {
    globalThis._originalCloseDialog = dialog.showMessageBoxSync
    globalThis._closePrompts = 0
    dialog.showMessageBoxSync = () => {
      globalThis._closePrompts++
      return 0
    }
    BrowserWindow.getAllWindows()[0].close()
  })
  await page.waitForTimeout(250)
  assert.equal(page.isClosed(), false)
  assert.equal(await app.evaluate(() => globalThis._closePrompts), 1)
  await app.evaluate(({ dialog }) => {
    dialog.showMessageBoxSync = globalThis._originalCloseDialog
  })
  await closeEditor()
  report.checks.push(
    'Closing the desktop app with unsaved editor changes prompts; cancel keeps the workspace and values open',
  )
}

async function checkSettingsAndQuiz() {
  await reset()
  await nav('设置与备份')
  await page
    .getByRole('radiogroup', { name: '近义词模式', exact: true })
    .getByRole('radio', { name: '联网校验' })
    .click()
  let selectBox = await page.getByRole('radiogroup', { name: '近义词模式', exact: true }).boundingBox(),
    sectionBox = await page
      .locator('section')
      .filter({ has: page.getByRole('radiogroup', { name: '近义词模式', exact: true }) })
      .boundingBox()
  assert.ok(sectionBox.x + sectionBox.width - selectBox.x - selectBox.width < 35)
  for (const b of await page.locator('.backup-primary-actions > button').all()) {
    const box = await b.boundingBox()
    assert.ok(box.width < 240)
  }
  await shot('05-v2-settings-light')
  report.checks.push(
    'Synonym selector aligns to right edge; backup primary actions stay natural width on a wide screen',
  )

  await nav('综合抽查')
  await page.getByRole('button', { name: '看中文 · 选英文 再认练习', exact: true }).click()
  await page.getByRole('button', { name: /^开始/ }).click()
  assert.equal(await page.locator('.quiz-option').count(), 4)
  const bounds = await page.locator('.quiz-option').evaluateAll((els) =>
    els.map((e) => {
      const r = e.getBoundingClientRect()
      return { x: r.x, y: r.y, w: r.width, h: r.height }
    }),
  )
  assert.ok(Math.abs(bounds[0].y - bounds[1].y) < 2)
  assert.ok(Math.abs(bounds[2].y - bounds[3].y) < 2)
  assert.ok(Math.abs(bounds[0].x - bounds[2].x) < 2)
  await shot('06-v2-choice-aligned')
  await page.getByRole('button', { name: '更多操作' }).click()
  await page.getByRole('menuitem', { name: '外观' }).waitFor()
  await page.keyboard.press('a')
  assert.equal(
    await page.locator('.quiz-option[data-state="idle"]').count(),
    4,
    'Menu input must not answer a quiz',
  )
  await page.keyboard.press('Escape')
  await page.getByRole('menu').waitFor({ state: 'hidden' })
  await page.getByRole('button', { name: '结束本轮', exact: true }).click()
  await page.getByRole('button', { name: '近义组回忆 每组一题 · 按词计分', exact: true }).click()
  await page.getByRole('combobox').first().click()
  await page.getByRole('option', { name: /近义组 · 寓言/ }).click()
  await page.getByRole('button', { name: /^开始/ }).click()
  assert.equal(await page.locator('.quiz-prompt-text').textContent(), '寓言')
  assert.equal(await page.locator('.quiz-prompt-meta').getByText('近义组回忆', { exact: true }).count(), 1)
  assert.equal(
    await page
      .locator('.study-workspace')
      .getByText(/笔记已隐藏|来源：Open English/)
      .count(),
    0,
  )
  await shot('07-v2-synonym-prompt')
  report.checks.push(
    'Four multiple-choice buttons form aligned 2x2 rows; cleaned synonym prompt has no source or developer defensive copy',
  )
}

async function checkNarrowWindows() {
  await nav('设置与备份')
  await page.getByRole('button', { name: /^深色 / }).click()
  await nav('录入与管理词汇')
  await shot('08-v2-cards-dark')
  await card('stories').getByRole('button', { name: '编辑 近义组 · 寓言', exact: true }).click()
  await page.setViewportSize({ width: 390, height: 900 })
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
  const footer = page.locator('.management-editor-dialog [data-slot=dialog-footer]')
  // Electron can deliver the viewport change a frame after setViewportSize resolves.
  await page.waitForFunction(() => Math.abs(innerHeight - 900) < 2 && Math.abs(innerWidth - 390) < 2, null, {
    timeout: 5000,
  })
  await shot('09-v2-editor-narrow')
  const bottom = await footer.evaluate((el) => el.getBoundingClientRect().bottom)
  assert.ok(bottom <= page.viewportSize().height - 112 + 1, 'Editor footer leaves room for undo')
  await closeEditor()
  for (const width of [820, 390]) {
    await page.setViewportSize({ width, height: 900 })
    for (const name of ['录入与管理词汇', '设置与备份']) {
      await nav(name)
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
    }
  }
  report.checks.push(
    'Cards, unified editor and settings remain within 1920/820/390 widths in light/dark themes',
  )
}

run(
  async () => {
    const desktop = await launchDesktop()
    page = desktop.page
    await checkWordEditing()
    await checkGroupMoves()
    await checkOverlappingGroups()
    await checkDropZonesAndCancellation()
    await checkEdgeScrolling()
    await checkMemberEditing(desktop.app)
    await checkSettingsAndQuiz()
    await checkNarrowWindows()
  },
  () => shot('v2-failure'),
)
