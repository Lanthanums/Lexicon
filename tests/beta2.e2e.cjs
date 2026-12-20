const { desktopFixture } = require('./desktopFixture.cjs')
const {
  checkComposition,
  checkMirrorUnchanged,
  editAndWaitForMirror,
  frontNotice,
  importAndWaitForMirror,
  readMirror,
  out,
  skipGuide,
} = require('./pageFixture.cjs')
const { report, run, launchDesktop } = desktopFixture('beta2')
const path = require('node:path'),
  assert = require('node:assert/strict')

report.screenshots = []
let page
const nav = async (name) => {
  await page.getByRole('navigation').getByRole('button', { name, exact: true }).click()
  await page.waitForTimeout(280)
}
const entryFocused = () =>
  page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === '录入英文单词')
async function shot(name, fullPage = false) {
  await page.waitForTimeout(250)
  await page.screenshot({ path: path.join(out, name + '.png'), fullPage, animations: 'disabled' })
  report.screenshots.push(name + '.png')
}
async function importFixture(fixture) {
  await nav('设置与备份')
  await importAndWaitForMirror(page, 'synthetic-beta2.json', fixture)
}
function fixture(count = 65) {
  const f = {
    words: {},
    groups: {},
    synonymSets: {},
    stats: {},
    settings: { threshold: 0.7, dictProviders: [{ id: 'youdao-web', label: '网易有道', enabled: true }] },
    activity: {},
    learning: { enabled: false, addCount: 0, traces: [] },
  }
  for (let i = 0; i < count; i++) {
    const text = 'fixture' + String.fromCharCode(97 + Math.floor(i / 26)) + String.fromCharCode(97 + (i % 26))
    f.words[text] = {
      id: text,
      text,
      gloss: '练习词义 ' + i,
      meanings: [],
      source: 'manual',
      groupId: text,
      addedAt: i,
    }
    f.groups[text] = { id: text, wordIds: [text], manual: false, createdAt: i }
  }
  const today = new Date(),
    key = (d) =>
      `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  for (let i = 0; i < 14; i++) {
    const d = new Date(today)
    d.setDate(d.getDate() - i)
    f.activity[key(d)] = { added: (i % 4) + 1, reviewed: 14 - i }
  }
  return f
}
async function mockDictionary() {
  await page.evaluate(() => {
    const native = window.fetch.bind(window)
    window._entryRequests = []
    window.fetch = async (input, options) => {
      const requestUrl = new URL(String(input), location.href)
      const url = requestUrl.pathname === '/fwd' ? new URL(requestUrl.searchParams.get('url')) : requestUrl
      if (
        url.hostname === 'en.wiktionary.org' ||
        url.hostname === 'api.dictionaryapi.dev' ||
        url.hostname === 'api.mymemory.translated.net'
      ) {
        window._backupRequests ??= []
        window._backupRequests.push(url.hostname)
        if (!window._allowBackup) return new Response(null, { status: 404 })
        if (url.hostname === 'api.dictionaryapi.dev') {
          if (url.pathname.endsWith('/pneumatic'))
            return Response.json([
              {
                word: 'pneumatic',
                phonetic: '/njuːˈmætɪk/',
                meanings: [
                  { partOfSpeech: 'adjective', definitions: [{ definition: 'Powered by compressed air.' }] },
                ],
              },
            ])
          return Response.json([
            {
              phonetic: '/ˈefluənt/',
              meanings: [
                {
                  partOfSpeech: 'noun',
                  definitions: [{ definition: 'Liquid waste flowing out of a plant.' }],
                },
              ],
            },
          ])
        }
        if (url.hostname === 'api.mymemory.translated.net')
          return Response.json({
            responseData: {
              translatedText: url.searchParams.get('q') === 'pneumatic' ? '气动的' : '流出的液体；工业废水',
            },
          })
        return new Response(null, { status: 404 })
      }
      if (!url.pathname.startsWith('/youdao/')) return native(input, options)
      const word = url.searchParams.get('q')
      // The home page can finish its independent word-of-the-day lookup mid-test.
      if (['effluent', 'affluent', 'effulgent', 'meandering', 'delayedword', 'pneumatic'].includes(word))
        window._entryRequests.push(word)
      if (word === 'meandering') {
        // Keep this provider pending until the test releases it, even after abort.
        await new Promise((resolve) => {
          window._releaseDelayedLookup = resolve
        })
        window._delayedLookupReturned = true
      }
      if (['unsourced', 'blankmeaning'].includes(word))
        return new Response('{}', { headers: { 'Content-Type': 'application/json' } })
      const definitions = { lethal: '致命的，致死的', leather: '皮革', fatal: '致命的；灾难性的' }
      if (Object.hasOwn(definitions, word)) {
        return Response.json({
          input: word,
          ec: { word: { trs: [{ pos: word === 'leather' ? 'n.' : 'adj.', tran: definitions[word] }] } },
        })
      }
      if (word === 'pneumatic')
        return Response.json({
          input: 'Flagstaff',
          meta: { input: 'Flagstaff' },
          ec: {
            word: [
              {
                'return-phrase': { l: { i: 'Flagstaff' } },
                ukphone: 'ˈflæɡstɑːf',
                trs: [{ tr: [{ l: { i: ['n. 旗杆'] } }] }],
              },
            ],
          },
          web_trans: {
            'web-translation': [
              { key: 'Flagstaff', trans: [{ value: '旗杆镇' }, { value: '旗杆市' }, { value: '旗杆' }] },
            ],
          },
        })
      return new Response(
        JSON.stringify({
          input: word,
          ec: {
            word: {
              trs: [
                {
                  pos: 'adj.',
                  tran: word === 'effluent' ? '富有' : word === 'affluent' ? '富裕的' : '词义 ' + word,
                },
              ],
            },
          },
        }),
        { headers: { 'Content-Type': 'application/json' } },
      )
    }
  })
}

async function checkLayoutAndFocus() {
  await page.locator('nav[aria-label=主导航]').waitFor()
  await page.setViewportSize({ width: 1360, height: 1000 })
  await skipGuide(page)

  await importFixture(fixture(4))
  await nav('录入与管理词汇')
  await entryFocused()
  const four = await page.locator('[data-card-id]').evaluateAll((cards) =>
    cards.map((card) => {
      const { x, y } = card.getBoundingClientRect()
      return { id: card.getAttribute('data-card-id'), x, y }
    }),
  )
  assert.deepEqual(
    four.map((card) => card.id),
    ['fixturead', 'fixtureac', 'fixtureab', 'fixtureaa'],
  )
  assert.ok(
    four[0].x < four[1].x &&
      four[1].x < four[2].x &&
      four.slice(0, 3).every((card) => Math.abs(card.y - four[0].y) < 1),
  )
  assert.ok(four[3].y > four[0].y && Math.abs(four[3].x - four[0].x) < 1)
  await page.getByRole('button', { name: '列表视图', exact: true }).click()
  await entryFocused()
  await page.getByRole('combobox', { name: '排序方式' }).click()
  await page.getByRole('option', { name: 'A → Z', exact: true }).click()
  await entryFocused()
  await page.getByRole('button', { name: '独立单词', exact: true }).click()
  await entryFocused()
  await page.getByRole('button', { name: '独立单词', exact: true }).click()
  await entryFocused()
  await page.getByRole('button', { name: '搜索词库', exact: true }).click()
  await page.getByRole('textbox', { name: '搜索关键词' }).fill('fixturead')
  await page.keyboard.press('Escape')
  await entryFocused()
  await page.getByRole('button', { name: '编辑 fixturead', exact: true }).click()
  await page.getByRole('dialog').getByRole('button', { name: '取消', exact: true }).click()
  await entryFocused()
  await page.getByRole('button', { name: '瀑布流视图', exact: true }).click()
  await entryFocused()
  report.checks.push(
    'Four cards are sorted left to right as 3+1, and switching views, sorting, filtering, search and editing restore entry focus',
  )
}

async function checkMasonry() {
  const uneven = fixture(7)
  for (const id of ['fixtureaa', 'fixtureab', 'fixtureac']) {
    delete uneven.groups[id]
    uneven.words[id].groupId = 'fixtureaf'
    uneven.groups.fixtureaf.wordIds.push(id)
  }
  for (const id of ['fixtureag', 'fixtureae'])
    uneven.words[id].gloss = '包含长释义和多个短语的词条。'.repeat(30)
  await importFixture(uneven)
  await nav('录入与管理词汇')
  const masonry = page.locator('.management-masonry')
  const packedBelow = (upper, lower) =>
    masonry.evaluate(
      (container, { upper, lower }) => {
        const a = container.querySelector(`[data-card-id="${upper}"]`)?.getBoundingClientRect()
        const b = container.querySelector(`[data-card-id="${lower}"]`)?.getBoundingClientRect()
        return (
          a &&
          b &&
          Math.abs(a.x - b.x) < 1 &&
          Math.abs(b.top - a.bottom - parseFloat(getComputedStyle(container).rowGap)) < 1
        )
      },
      { upper, lower },
    )
  // Fonts and collapsed glosses settle a frame or two after import; judge the settled layout.
  const settled = async (upper, lower) => {
    for (let i = 0; i < 20; i++) {
      if (await packedBelow(upper, lower)) return true
      await page.waitForTimeout(100)
    }
    return false
  }
  assert.ok(await settled('fixtureag', 'fixturead'))
  const tall = await masonry.locator('[data-card-id=fixtureaf]').boundingBox()
  const fourth = await masonry.locator('[data-card-id=fixturead]').boundingBox()
  assert.ok(fourth.y + fourth.height < tall.y + tall.height)
  await masonry.locator('[data-card-id=fixtureag]').getByRole('button', { name: '展开释义' }).click()
  await page.waitForTimeout(230)
  await page.waitForFunction(
    () =>
      document.querySelector('[data-card-id=fixturead]').style.getPropertyValue('--masonry-column') === '2',
  )
  assert.ok(await packedBelow('fixtureae', 'fixturead'))
  await masonry.locator('[data-card-id=fixtureag]').getByRole('button', { name: '收起释义' }).click()
  await page.waitForTimeout(230)
  await page.waitForFunction(
    () =>
      document.querySelector('[data-card-id=fixturead]').style.getPropertyValue('--masonry-column') === '0',
  )
  assert.ok(await packedBelow('fixtureag', 'fixturead'))
  await shot('49-uneven-masonry')
  report.checks.push(
    'Uneven cards fill the shortest column immediately, repacking after gloss expansion and collapse',
  )
}

async function checkEntryAndRetry(input) {
  await importFixture(fixture())
  await nav('录入与管理词汇')
  await mockDictionary()
  await input.fill('effluent;affluent;effulgent')
  await page.getByRole('button', { name: '查询并加入', exact: true }).click()
  await page.waitForFunction(() =>
    Object.values(JSON.parse(localStorage.getItem('lexicon-state-v1')).words).some(
      (w) => w.text === 'effulgent',
    ),
  )
  let saved = await readMirror(page)
  assert.equal(Object.keys(saved.words).length, 68)
  assert.deepEqual(await page.evaluate(() => window._entryRequests), ['effluent', 'affluent', 'effulgent'])
  const eff = Object.values(saved.words).find((w) => w.text === 'effluent'),
    aff = Object.values(saved.words).find((w) => w.text === 'affluent')
  assert.equal(eff.groupId, aff.groupId)
  assert.equal(await page.getByRole('dialog').count(), 0)
  assert.equal(await page.locator('[data-sonner-toast]').filter({ hasText: '已入库 3 个单词' }).count(), 1)
  await shot('42-batch-result')
  report.checks.push(
    'Semicolon queue queries in order, groups words from the same batch and emits one combined result notification',
  )
  await entryFocused()
  const originalOrder = saved.groups[eff.groupId].wordIds
  const shapeCard = page.locator(`[data-card-id="${eff.groupId}"]`)
  const retryMenu = shapeCard.getByRole('button', { name: '重试组内单词的释义', exact: true })
  assert.equal(
    await retryMenu.evaluate((button) =>
      button.nextElementSibling?.getAttribute('aria-label')?.startsWith('编辑 '),
    ),
    true,
  )
  const retryEffluent = async (message) => {
    await retryMenu.click()
    // The result toast can appear in the same turn as menu dismissal.
    await Promise.all([
      page.getByText(message, { exact: true }).waitFor(),
      page.getByRole('menuitem', { name: '重试 effluent', exact: true }).click(),
    ])
    await entryFocused()
  }
  await retryEffluent('「effluent」的释义未更新')
  assert.equal(saved.words[eff.id].gloss, '富有')
  await checkMirrorUnchanged(page, saved)
  await page.evaluate(() => {
    window._allowBackup = true
  })
  saved = await editAndWaitForMirror(page, () => retryEffluent('「effluent」的释义已更新'))
  assert.equal(saved.words[eff.id].gloss, '流出的液体；工业废水')
  assert.equal(saved.words[eff.id].phonetic, '/ˈefluənt/')
  assert.match(saved.words[eff.id].meanings[0].en, /Liquid waste/)
  assert.equal(saved.words[eff.id].groupId, eff.groupId)
  assert.deepEqual(saved.groups[eff.groupId].wordIds, originalOrder)
  assert.deepEqual(await page.evaluate(() => window._entryRequests), ['effluent', 'affluent', 'effulgent'])
  assert.ok(await shapeCard.getByRole('button', { name: '重试 affluent 的释义', exact: true }).isVisible())
  report.checks.push(
    'Retry beside the pencil targets one suspect member, bypasses Youdao, preserves the original on failure and updates shared definitions on success',
  )

  await input.fill('coriander;unsourced;blankmeaning')
  await page.getByRole('button', { name: '查询并加入', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '补充中文释义', exact: true })
  await dialog.waitFor()
  assert.equal(await page.getByRole('dialog').count(), 1)
  assert.equal(Object.keys(saved.words).length, 68)
  await checkMirrorUnchanged(page, saved)
  const missing = dialog.getByPlaceholder('输入中文释义')
  assert.equal(await missing.count(), 2)
  await missing.first().fill('手动补充释义')
  await shot('43-batch-review')
  saved = await editAndWaitForMirror(page, () =>
    dialog.getByRole('button', { name: '继续录入', exact: true }).click(),
  )
  await dialog.waitFor({ state: 'hidden' })
  assert.equal(Object.keys(saved.words).length, 70)
  assert.ok(Object.values(saved.words).some((w) => w.text === 'unsourced' && w.gloss === '手动补充释义'))
  assert.ok(!Object.values(saved.words).some((w) => w.text === 'blankmeaning'))
  assert.equal(await input.inputValue(), 'blankmeaning')
  assert.equal(
    await page.locator('[data-sonner-toast]').filter({ hasText: '已跳过缺少释义的词：blankmeaning' }).count(),
    1,
  )
  await entryFocused()
  report.checks.push(
    'Multiple missing definitions share one review dialog, stage no partial writes, accept manual meanings and summarize skipped exceptions once',
  )

  await input.fill('meandering;delayedword')
  await page.getByRole('button', { name: '查询并加入', exact: true }).click()
  await page.waitForFunction(() => typeof window._releaseDelayedLookup === 'function')
  await page.getByRole('button', { name: '取消查询', exact: true }).click()
  await input.fill('cotangent')
  await page.getByRole('button', { name: '查询并加入', exact: true }).click()
  await page.waitForFunction(() =>
    Object.values(JSON.parse(localStorage.getItem('lexicon-state-v1')).words).some(
      (w) => w.text === 'cotangent',
    ),
  )
  saved = await readMirror(page)
  await page.evaluate(() => window._releaseDelayedLookup())
  await page.waitForFunction(() => window._delayedLookupReturned)
  // The mock has returned, but the cancelled pipeline can still be processing the response.
  await page.waitForTimeout(480)
  await checkMirrorUnchanged(page, saved)
  assert.ok(!Object.values(saved.words).some((w) => ['meandering', 'delayedword'].includes(w.text)))
  assert.equal(await page.getByRole('button', { name: '取消查询', exact: true }).count(), 0)
  assert.equal(await page.getByRole('dialog').count(), 0)
  // Lookups run concurrently, so both words may already be requested; cancelling must still discard their late responses.
  report.checks.push(
    'Cancel never re-submits the form; even a late provider response cannot add a word or reset a newer query',
  )
}

async function checkStickyControls() {
  await page.evaluate(() => window.scrollTo(0, 0))
  const controls = page.locator('.management-sticky-inner'),
    resting = await controls.boundingBox()
  for (const [scroll, compact] of [
    [70, false],
    [75, true],
    [45, true],
    [25, true],
    [20, false],
    [45, false],
    [1100, true],
  ]) {
    await page.evaluate((y) => window.scrollTo(0, y), scroll)
    await page.waitForFunction(
      (compact) => {
        const header = document.querySelector('.masthead')
        const toolbar = document.querySelector('.management-sticky-inner')
        return (
          document.documentElement.hasAttribute('data-compact') === compact &&
          Math.abs(header.getBoundingClientRect().height - (compact ? 40 : 56)) < 1 &&
          ![header, toolbar].some((el) =>
            el.getAnimations({ subtree: true }).some((anim) => anim.playState === 'running'),
          )
        )
      },
      compact,
      { timeout: 5000 },
    )
    const box = await controls.boundingBox(),
      header = await page.locator('.masthead').boundingBox()
    // Fractional Windows display scaling rounds to the nearest physical pixel.
    assert.ok(Math.abs((await page.evaluate(() => scrollY)) - scroll) < 1)
    assert.equal(header.y, 0)
    assert.ok(Math.abs(header.height - (compact ? 40 : 56)) < 1)
    assert.ok(Math.abs(box.y - header.height) < 1, JSON.stringify({ box, header, scroll }))
    assert.equal(await page.locator('html').evaluate((el) => el.hasAttribute('data-compact')), compact)
    assert.equal(
      await page
        .locator('nav .nav-label')
        .first()
        .evaluate((el) => el.offsetWidth === 0),
      compact,
    )
    assert.ok(compact ? box.height < resting.height : Math.abs(box.height - resting.height) < 1)
    assert.ok(await controls.getByRole('textbox', { name: '录入英文单词' }).isVisible())
  }
  await entryFocused()
  await shot('44-sticky-entry')
  for (const width of [820, 390]) {
    await page.setViewportSize({ width, height: 900 })
    await page.waitForTimeout(300)
    const b = await controls.boundingBox()
    assert.ok(b.height < 500)
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
  }
  await page.emulateMedia({ reducedMotion: 'reduce' })
  assert.equal(await controls.evaluate((el) => getComputedStyle(el).transitionDuration), '1e-05s')
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  report.checks.push(
    'Entry and management controls condense once pinned and restore at rest, with no horizontal overflow at desktop/tablet/phone widths',
  )
}

async function checkHomeAndBackup() {
  await page.setViewportSize({ width: 1920, height: 1100 })
  await nav('今日学习')
  assert.equal(await page.getByText('Look closer', { exact: true }).count(), 0)
  const chart = page.getByTestId('home-activity')
  await chart.waitFor()
  assert.equal(await chart.getByRole('img', { name: /近14天录入/ }).count(), 1)
  // The responsive chart mounts before its debounced size observer draws the axes.
  const ticks = chart.locator('.recharts-yAxis .recharts-cartesian-axis-tick')
  await ticks.first().waitFor({ state: 'visible', timeout: 5000 })
  assert.ok((await ticks.count()) > 0)
  await chart.getByRole('button', { name: '近 30 天', exact: true }).click()
  assert.equal(await chart.getByRole('img', { name: /近30天录入/ }).count(), 1)
  await shot('45-home-light', true)
  await nav('设置与备份')
  const backup = page
    .locator('.settings-card')
    .filter({ has: page.getByRole('heading', { name: '数据与备份', exact: true }) })
  const exp = await backup.getByRole('button', { name: '导出备份', exact: true }).boundingBox(),
    imp = await backup.getByRole('button', { name: '导入备份', exact: true }).boundingBox(),
    folder = await backup.getByRole('button', { name: '打开数据文件夹', exact: true }).boundingBox(),
    restore = await backup.getByRole('button', { name: '恢复导入前副本', exact: true }).boundingBox(),
    del = await backup.getByRole('button', { name: '清空全部数据', exact: true }).boundingBox()
  assert.ok(Math.abs(exp.y - imp.y) < 2)
  assert.ok(folder.x > imp.x + imp.width + 100)
  assert.ok(restore.y > exp.y + exp.height + 20)
  assert.ok(Math.abs(restore.y - del.y) < 5)
  assert.ok(exp.width < 240 && imp.width < 240)
  await backup.scrollIntoViewIfNeeded()
  await shot('46-backup-layout')
  await page.getByRole('button', { name: /^深色 / }).click()
  await nav('今日学习')
  await shot('47-home-dark', true)
  for (const width of [820, 390]) {
    await page.setViewportSize({ width, height: 900 })
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
  }
  report.checks.push(
    'Homepage removes obsolete links, renders labelled history charts with 14/30-day detail, and backup actions form three clear spatial groups in the existing palette',
  )
}

async function checkEntryDecisions(input) {
  await page.setViewportSize({ width: 1440, height: 1000 })
  const ties = fixture(0)
  for (const text of ['dare', 'care']) {
    ties.words[text] = {
      id: text,
      text,
      gloss: '示例词义',
      meanings: [],
      source: 'manual',
      groupId: text,
      addedAt: 1,
    }
    ties.groups[text] = { id: text, wordIds: [text], manual: false, createdAt: 1 }
  }
  await importFixture(ties)
  const beforeChoices = await readMirror(page)
  assert.equal(Object.keys(beforeChoices.words).length, 2)
  await nav('录入与管理词汇')
  await input.fill('fare;mare;unsourced')
  const glossReview = page.getByRole('dialog', { name: '补充中文释义', exact: true })
  const shapeReview = page.getByRole('dialog', { name: '选择形近组', exact: true })
  for (const cancel of [true, false]) {
    await page.getByRole('button', { name: '查询并加入', exact: true }).click()
    const glossField = glossReview.getByRole('textbox', { name: '中文释义', exact: true })
    await glossField.fill('补充的释义')
    await checkComposition(glossField)
    await glossReview.getByRole('button', { name: '继续录入', exact: true }).click()
    await shapeReview.getByText('fare', { exact: true }).waitFor()
    assert.equal(await shapeReview.getByRole('radio').count(), 3)
    const confirm = shapeReview.getByRole('button', { name: '确认选择', exact: true })
    assert.equal(await confirm.isEnabled(), false)
    await shapeReview.getByRole('radio', { name: /care/ }).check()
    await confirm.click()
    await shapeReview.getByText('mare', { exact: true }).waitFor()
    assert.equal(await confirm.isEnabled(), false)
    await checkMirrorUnchanged(page, beforeChoices)
    if (cancel) {
      await shapeReview.getByRole('button', { name: '取消本次录入', exact: true }).click()
      await shapeReview.waitFor({ state: 'hidden' })
      await checkMirrorUnchanged(page, beforeChoices)
    } else {
      await shot('48-batch-ties')
      await shapeReview.getByRole('radio', { name: /dare/ }).check()
      const saved = await editAndWaitForMirror(page, () => confirm.click())
      await shapeReview.waitFor({ state: 'hidden' })
      assert.equal(Object.keys(saved.words).length, 5)
      assert.equal(Object.values(saved.words).find((w) => w.text === 'fare').groupId, 'care')
      assert.equal(Object.values(saved.words).find((w) => w.text === 'mare').groupId, 'dare')
    }
  }
  report.checks.push(
    'A missing definition and two ambiguous shape decisions are prompted separately; cancelling writes nothing and the last confirmation saves both selected groups',
  )
}

async function checkHeadwordRepair(input) {
  await importFixture(fixture(0))
  await nav('录入与管理词汇')
  await input.fill('pneumatic')
  await input.press('Enter')
  await page.waitForFunction(() =>
    Object.values(JSON.parse(localStorage.getItem('lexicon-state-v1')).words).some(
      (word) => word.text === 'pneumatic' && word.gloss === '气动的',
    ),
  )
  assert.equal(
    await page.evaluate(() => window._entryRequests.filter((word) => word === 'pneumatic').length),
    1,
  )
  const legacy = fixture(0)
  legacy.words.pneumatic = {
    id: 'pneumatic',
    text: 'pneumatic',
    gloss: '旗杆镇；旗杆市；旗杆',
    source: 'api',
    groupId: 'pneumatic',
    addedAt: 1,
    meanings: ['旗杆镇', '旗杆市', '旗杆'].map((zh) => ({ pos: '', en: '', zh })),
  }
  legacy.groups.pneumatic = { id: 'pneumatic', wordIds: ['pneumatic'], manual: true, createdAt: 1 }
  await importFixture(legacy)
  await nav('录入与管理词汇')
  await page
    .locator('[data-card-id=pneumatic]')
    .getByRole('button', { name: '重试 pneumatic 的释义', exact: true })
    .click()
  await page.waitForFunction(
    () => JSON.parse(localStorage.getItem('lexicon-state-v1')).words.pneumatic.gloss === '气动的',
  )
  assert.equal(
    await page.evaluate(() => window._entryRequests.filter((word) => word === 'pneumatic').length),
    1,
  )
  assert.equal(await page.getByRole('button', { name: '重试 pneumatic 的释义', exact: true }).count(), 0)
  report.checks.push(
    'A mismatched Youdao headword is rejected before pneumatic is saved; the old Flagstaff gloss exposes Retry and is repaired',
  )
}

async function checkMemberships(input) {
  for (const entries of [
    ['leather', 'lethal', 'fatal'],
    ['leather', 'fatal', 'lethal'],
    ['lethal;leather;fatal'],
  ]) {
    await importFixture(fixture(0))
    await nav('录入与管理词汇')
    let count = 0
    for (const entry of entries) {
      count += entry.split(';').length
      await input.fill(entry)
      await input.press('Enter')
      await page.waitForFunction(
        (n) => Object.keys(JSON.parse(localStorage.getItem('lexicon-state-v1')).words).length === n,
        count,
      )
    }
    const dual = await readMirror(page)
    const [lethal, leather, fatal] = ['lethal', 'leather', 'fatal'].map((text) =>
      Object.values(dual.words).find((word) => word.text === text),
    )
    assert.deepEqual(new Set(dual.groups[lethal.groupId].wordIds), new Set([lethal.id, leather.id]))
    assert.equal(Object.keys(dual.synonymSets).length, 1)
    assert.deepEqual(new Set(Object.values(dual.synonymSets)[0].wordIds), new Set([lethal.id, fatal.id]))
    assert.equal(
      await page.locator(`[data-card-kind=shape] [data-management-word="${lethal.id}"]`).count(),
      1,
    )
    assert.equal(
      await page.locator(`[data-card-kind=synonym] [data-management-word="${lethal.id}"]`).count(),
      1,
    )
    assert.equal(await page.locator('[data-card-kind=isolated]').count(), 0)
  }
  report.checks.push(
    'Sequential and batch entry each create a lethal / leather shape group and a lethal / fatal synonym group',
  )

  const conflict = fixture(0)
  for (const text of ['leather', 'lethal']) {
    conflict.words[text] = {
      id: text,
      text,
      gloss: text === 'leather' ? '皮革' : '致命的',
      meanings: [],
      source: 'api',
      groupId: 'shape',
      addedAt: 1,
    }
  }
  conflict.groups.shape = { id: 'shape', wordIds: ['leather', 'lethal'], manual: true, createdAt: 1 }
  const oldNear = {
    id: 'old-near',
    name: '旧近义组',
    notes: '原始笔记',
    wordIds: ['leather', 'lethal'],
    createdAt: 1,
  }
  conflict.synonymSets[oldNear.id] = oldNear
  await importFixture(conflict)
  await nav('录入与管理词汇')
  await input.fill('fatal')
  const repaired = await editAndWaitForMirror(page, () => input.press('Enter'))
  await page.getByText('已入库 1 个单词', { exact: true }).waitFor()
  assert.equal(await page.getByRole('dialog').count(), 0)
  const fatal = Object.values(repaired.words).find((word) => word.text === 'fatal')
  await frontNotice(page).getByRole('button', { name: '查看', exact: true }).click()
  await page.locator(`[data-management-word="${fatal.id}"][data-located]`).first().waitFor()
  await entryFocused()
  assert.deepEqual(repaired.groups.shape.wordIds, ['leather', 'lethal'])
  assert.deepEqual(repaired.synonymSets[oldNear.id], oldNear)
  assert.deepEqual(repaired.synonymSets['near-' + fatal.id].wordIds, ['lethal', fatal.id])
  assert.equal(repaired.relationArchive, undefined)
  assert.equal(await page.locator('[data-card-kind=isolated]').getByText('fatal', { exact: true }).count(), 0)
  report.checks.push(
    'A word from an incompatible synonym group can join a new group without a prompt, preserving the original group and notes',
  )
}

async function checkMultipleSenses(input) {
  const senses = fixture(0)
  for (const [text, gloss] of [
    ['banking concern', '银行机构'],
    ['depository financial institution', '存款金融机构'],
    ['coin bank', '储钱罐'],
    ['money box', '存钱盒'],
    ['rely', '依赖'],
  ]) {
    senses.words[text] = { id: text, text, gloss, meanings: [], source: 'manual', groupId: text, addedAt: 1 }
    senses.groups[text] = { id: text, wordIds: [text], manual: false, createdAt: 1 }
  }
  senses.synonymSets.finance = {
    id: 'finance',
    name: '金融机构',
    notes: '保留金融笔记',
    wordIds: ['depository financial institution', 'banking concern'],
    createdAt: 1,
  }
  senses.synonymSets.savings = {
    id: 'savings',
    name: '储钱罐',
    notes: '保留储蓄笔记',
    wordIds: ['coin bank', 'money box'],
    createdAt: 2,
  }
  senses.settings.threshold = 0.95
  await importFixture(senses)
  await nav('录入与管理词汇')
  await input.fill('bank')
  const bankState = await editAndWaitForMirror(page, () => input.press('Enter'))
  const notice = page.getByText(/「bank」已加入 3 个近义组/)
  for (const group of ['金融机构', '储钱罐', '依赖'])
    assert.match(await notice.textContent(), new RegExp(group))
  assert.equal(await page.getByRole('dialog').count(), 0)
  const bank = Object.values(bankState.words).find((word) => word.text === 'bank')
  const bankRows = page.locator(`[data-management-word="${bank.id}"]`)
  assert.equal(await bankRows.count(), 3)
  for (const id of ['finance', 'savings']) {
    assert.deepEqual(bankState.synonymSets[id], {
      ...senses.synonymSets[id],
      wordIds: [...senses.synonymSets[id].wordIds, bank.id],
    })
  }
  assert.deepEqual(bankState.synonymSets['near-' + bank.id].wordIds, ['rely', bank.id])
  await page.getByRole('button', { name: '列表视图', exact: true }).click()
  assert.equal(await bankRows.count(), 1)
  assert.deepEqual(await bankRows.getByRole('button', { name: /近义组 · / }).allTextContents(), [
    '近义组 · 金融机构',
    '近义组 · 储钱罐',
    '近义组 · 依赖',
  ])
  await bankRows.getByRole('button', { name: '近义组 · 储钱罐', exact: true }).click()
  await page.locator('[data-card-id=savings]').getByText('bank', { exact: true }).waitFor()
  await page.getByRole('button', { name: '搜索词库', exact: true }).click()
  await page.getByRole('textbox', { name: '搜索关键词' }).fill('bank')
  const bankResult = page.getByRole('dialog').getByRole('button', { name: /^bank .*金融机构.*储钱罐.*依赖/ })
  await bankResult.waitFor()
  await page.keyboard.press('Escape')
  await nav('综合抽查')
  await page.getByRole('button', { name: '近义组回忆 每组一题 · 按词计分', exact: true }).click()
  await page.getByRole('combobox').first().click()
  for (const group of ['金融机构', '储钱罐', '依赖'])
    await page.getByRole('option', { name: new RegExp(group) }).waitFor()
  await page.keyboard.press('Escape')
  report.checks.push(
    'Real WordNet senses add bank to three groups without a prompt; toast, cards, list links, search and group recall reflect all memberships',
  )
}

async function checkDueSelection() {
  const f = fixture(3),
    ids = Object.keys(f.words)
  f.words[ids[0]].gloss = '已经到期的测试词'
  f.stats[ids[0]] = {
    correct: 2,
    wrong: 0,
    level: 2,
    lastSeen: Date.now() - 3 * 86400000,
    dueAt: Date.now() - 86400000,
  }
  f.stats[ids[2]] = { correct: 2, wrong: 0, level: 2, lastSeen: Date.now(), dueAt: Date.now() + 7 * 86400000 }
  await importFixture(f)
  await nav('综合抽查')
  assert.equal(await page.getByText(/推演假设|每日三档合计|不推测未记录的学习/).count(), 0)
  await page.getByRole('button', { name: '听义拼写 主动回忆', exact: true }).click()
  await page.getByRole('button', { name: /^开始/ }).click()
  assert.equal(await page.locator('.quiz-prompt-text').textContent(), '已经到期的测试词')
  await page.getByPlaceholder('拼出这个单词…').fill(ids[0])
  const saved = await editAndWaitForMirror(page, () =>
    page.getByRole('button', { name: '确定', exact: true }).click(),
  )
  assert.ok(saved.stats[ids[0]].memory?.stability > 0)
  assert.ok(saved.stats[ids[0]].dueAt > Date.now())
  report.checks.push(
    'Quiz selects due words before new/future words and saves adaptive memory scheduling; removed developer explanations stay absent',
  )
}

run(
  async () => {
    page = (await launchDesktop()).page
    await checkLayoutAndFocus()
    await checkMasonry()
    const input = page.getByRole('textbox', { name: '录入英文单词', exact: true })
    await checkEntryAndRetry(input)
    await checkStickyControls()
    await checkHomeAndBackup()
    await checkEntryDecisions(input)
    await checkHeadwordRepair(input)
    await checkMemberships(input)
    await checkMultipleSenses(input)
    await checkDueSelection()
  },
  () => shot('beta2-failure'),
)
