import assert from 'node:assert/strict'
import { checkComposition, checkMirrorUnchanged, editAndWaitForMirror, frontNotice, importAndWaitForMirror, readMirror } from './pageFixture.cjs'
import { openSeededLibrary, withBrowser } from './browserFixture.mjs'

async function checkInstruction(page, text) {
  const snapshot = await page.locator('.quiz-instruction').ariaSnapshot()
  assert.ok(snapshot.includes(text), snapshot)
}

// A manual correction or group breakdown must accept Enter without a mouse or a second focus change.
async function advanceFeedback(page, label) {
  const feedback = page.locator('.quiz-feedback')
  const button = feedback.getByRole('button', { name: label, exact: true })
  await button.waitFor()
  assert.equal(await button.evaluate(node => document.activeElement === node), true, label)
  await page.keyboard.press('Enter')
}

// Two deliveries in the same task see the same React render. Both are fresh events.
async function doubleEnter(field) {
  await field.evaluate(node => {
    for (let i = 0; i < 2; i++) {
      node.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    }
  })
}

await withBrowser(async (page, origin) => {
  const spellings = ['adapt', 'adept', 'adopt', 'apple', 'baker']
  const words = Object.fromEntries(spellings.map((id, i) => [id, {
    id, text: id, gloss: '词义' + (i + 1), meanings: [], groupId: id, source: 'manual', addedAt: i,
  }]))
  const groups = Object.fromEntries(spellings.map(id => [id, { id, wordIds: [id], manual: false, createdAt: 1 }]))
  const customSets = { test: { id: 'test', name: '自选范围', wordIds: spellings.slice(0, 2), notes: '', createdAt: 4 } }
  const synonymSets = { s: { id: 's', name: '近义范围', wordIds: spellings, notes: '', createdAt: 3 } }
  page.setDefaultTimeout(6000)
  await openSeededLibrary(page, origin, { words, groups, customSets, synonymSets, stats: {} })
  const button = name => page.getByRole('button', { name, exact: true })
  const quiz = button('综合抽查')
  const scope = page.locator('#quiz-scope')
  await quiz.click()
  await scope.click()
  await page.getByRole('option', { name: /自选范围/ }).click()
  assert.match(await scope.innerText(), /自选范围/)
  await button('录入与管理词汇').click()
  await page.locator('[data-card-id="test"]').getByRole('button', { name: /^编辑 / }).click()
  await button('解散关系组').click()
  await page.locator('[data-slot=popover-content]').getByRole('button', { name: '解散关系组' }).click()
  await page.getByRole('dialog').waitFor({ state: 'detached' })
  await quiz.click()
  assert.match(await scope.innerText(), /全部单词（5）/)
  assert.ok(await button('开始抽查').isEnabled())
  await button('近义组回忆 每组一题 · 按词计分').click()
  await button('开始抽查').click()
  await checkInstruction(page, '写出这个近义组里的英文单词，顺序不限')
  const boxes = page.getByRole('textbox', { name: /近义组成员拼写/ })
  await boxes.first().fill('adapt')
  await checkComposition(boxes.first())
  await boxes.first().press('Enter')
  await button('继续填写').click()
  await page.getByRole('alertdialog').waitFor({ state: 'detached' })
  assert.equal(await boxes.first().inputValue(), 'adapt')
  for (let i = 1; i < 4; i++) await boxes.nth(i).fill(spellings[i])
  await doubleEnter(boxes.last())
  await page.getByText('本题通过', { exact: true }).waitFor()
  await page.getByText('漏写', { exact: true }).waitFor()
  await advanceFeedback(page, '查看本轮结果')
  await page.getByText('本轮成绩', { exact: true }).waitFor()
  await page.getByText('正确率 100% · 完美', { exact: true }).waitFor()
  await page.getByText('通过', { exact: true }).waitFor()
  await button('错题重练（1）').click()
  assert.deepEqual(await boxes.evaluateAll(nodes => nodes.map(node => node.value)), Array(5).fill(''))
  for (let i = 0; i < 5; i++) await boxes.nth(i).fill(spellings[4 - i])
  const { stats } = await editAndWaitForMirror(page, () => button('提交答案').click())
  await button('查看本轮结果').click()
  assert.ok(await button('错题重练（0）').isDisabled())
  await button('再来一轮').click()
  await page.getByText(/下一轮没有可抽的近义组/).waitFor()
  assert.equal(stats.adapt.correct, 2)
  assert.equal(stats.baker.wrong, 1)
  assert.equal(stats.baker.correct, 1)
  await button('返回').click()
  assert.match(await scope.innerText(), /全部近义组（1）/)

  await button('看中文 · 选英文 再认练习').click()
  await button('开始抽查').click()
  await checkInstruction(page, '选出对应的英文单词')
  const options = page.locator('.quiz-option')
  const promptedWord = async () => spellings[Number((await page.locator('.quiz-prompt-text').textContent()).slice(-1)) - 1]
  const answerFor = async () => {
    const answer = await promptedWord()
    const index = (await options.allTextContents()).findIndex(label => label.endsWith(answer))
    assert.ok(index >= 0)
    return index
  }
  const firstAnswer = await answerFor()
  const wrong = (firstAnswer + 1) % 4
  await checkComposition(options.first(), String(wrong + 1))
  await button('今日学习').click()
  await page.keyboard.press(String(wrong + 1))
  await button('开始复习').click()
  await options.first().waitFor()
  assert.ok(await options.first().isEnabled())
  // An immediate click on the right option must not replace or credit the wrong keypress.
  const answer = await editAndWaitForMirror(page, () => options.evaluateAll((buttons, { firstAnswer, wrong }) => {
    buttons[wrong].dispatchEvent(new KeyboardEvent('keydown', {
      key: String(wrong + 1), bubbles: true, cancelable: true,
    }))
    buttons[firstAnswer].click()
  }, { firstAnswer, wrong }))
  await page.locator('.quiz-feedback-note').waitFor()
  const id = await promptedWord()
  const graded = answer.stats[id]
  assert.equal(graded.wrong, stats[id].wrong + 1)
  assert.equal(graded.correct, stats[id].correct)
  await advanceFeedback(page, '下一题（Enter）')
  const second = await answerFor()
  await page.keyboard.press('abcd'[second])
  await page.getByText('第 3 题', { exact: true }).waitFor()
  await page.getByText('1 对', { exact: true }).waitFor()
  await button('结束本轮').click()
  await page.locator('#quiz-mode-label').waitFor()

  await button('看英文 · 选中文 再认练习').click()
  await button('开始抽查').click()
  await checkInstruction(page, '选出正确的中文释义')
  await button('结束本轮').click()

  await button('近义组回忆 每组一题 · 按词计分').click()
  await button('开始抽查').click()
  for (const [i, value] of ['ADAPT', 'adept', 'AdApt', 'aple', 'zzzzzzzz'].entries()) await boxes.nth(i).fill(value)
  await button('提交答案').click()
  const verdicts = page.getByRole('listitem').filter({ hasText: /写对|错写|漏写/ })
  const expected = ['写对', '写对', '漏写', '错写', '漏写']
  await page.getByText('重复填写只计一次：AdApt').waitFor()
  await page.getByText('未能对应到成员：zzzzzzzz').waitFor()
  assert.deepEqual((await verdicts.allTextContents()).map(label => label.slice(0, 2)), expected)
  assert.match(await verdicts.nth(3).innerText(), /aple/)
  await button('查看本轮结果').click()
  await page.getByText('重复只计一次：AdApt').waitFor()
  await page.getByText('未通过', { exact: true }).waitFor()
  await page.getByText('未能对应：zzzzzzzz').waitFor()
  assert.deepEqual((await verdicts.allTextContents()).map(label => label.slice(0, 2)), expected)
  assert.match(await verdicts.nth(3).innerText(), /aple/)
})
console.log('Early confirmation, partial passes, fresh retry inputs, mastery and next-round exclusion passed.')

const singleWord = {
  words: { a: { id: 'a', text: 'able', groupId: 'g', gloss: '能够', source: 'manual', meanings: [], addedAt: 1 } },
  groups: { g: { id: 'g', wordIds: ['a'], manual: false, createdAt: 1 } }, stats: {},
}

await withBrowser(async (page, origin) => {
  page.setDefaultTimeout(6000)
  await openSeededLibrary(page, origin, singleWord)
  const button = name => page.getByRole('button', { name, exact: true })
  const quiz = button('综合抽查')
  await quiz.click()
  await button('听义拼写 主动回忆').click()
  await button('开始抽查').click()
  await checkInstruction(page, '拼出这个单词')
  const input = page.getByLabel('拼写答案')
  await input.fill('able')
  await button('设置与备份').click()
  await quiz.click()
  assert.equal(await input.inputValue(), 'able')
  await button('设置与备份').click()
  const reset = await importAndWaitForMirror(page, 'same-word.json', singleWord)
  await quiz.click()
  await button('开始抽查').waitFor()
  assert.equal(await input.count(), 0)
  assert.deepEqual(reset.stats, {})
  await checkMirrorUnchanged(page, reset)
  await button('今日学习').click()
  await button('开始复习').click()
  await button('提示：首字母').click()
  await input.fill('ABLE')
  await checkComposition(input)
  await input.press('Enter')
  await button('错题重练（1）').waitFor()
  await page.getByText('正确率 100% · 含提示后完成', { exact: true }).waitFor()
  await page.getByText('答对', { exact: true }).waitFor()
  await checkMirrorUnchanged(page, reset)
  await button('错题重练（1）').click()
  await button('提示：首字母').click()
  await page.getByText('首字母是 “a”', { exact: true }).waitFor()
  await button('提示：音标').click()
  await page.getByText('这个词没有收录音标，无法提供音标提示。可以再点一次查看完整单词。', { exact: true }).waitFor()
  await button('提示：完整单词').click()
  await page.getByText('完整单词：able', { exact: true }).waitFor()
  assert.ok(await button('已显示完整单词').isDisabled())
  await input.fill('able')
  const revealed = await editAndWaitForMirror(page, () => input.press('Enter'))
  await button('错题重练（1）').waitFor()
  assert.equal(revealed.stats.a.wrong, 1)
  await button('错题重练（1）').click()
  await input.fill('bad')
  const wrong = await editAndWaitForMirror(page, () => doubleEnter(input))
  assert.equal(wrong.stats.a.wrong, 2)
  await advanceFeedback(page, '查看本轮结果')
  await page.getByText('答错', { exact: true }).waitFor()
  await page.getByText(/^正确率 0%/).waitFor()
  await button('错题重练（1）').click()
  await input.fill('able')
  const retry = await editAndWaitForMirror(page, () => input.press('Enter'))
  await button('错题重练（0）').waitFor()
  assert.equal(retry.stats.a.correct, 1)
  assert.equal(retry.stats.a.wrong, 2)

  await button('再来一轮').click()
  await page.getByText(/下一轮没有可抽的单词/).waitFor()
  await button('返回').click()
  await button('开始抽查').click()
  async function editMeaning(value) {
    await button('录入与管理词汇').click()
    await page.locator('[data-card-id=a]').getByRole('button', { name: /^编辑 / }).click()
    await page.getByLabel('编辑 able 的中文释义').fill(value)
    await button('保存词条').click()
    await page.getByRole('dialog').waitFor({ state: 'detached' })
    await quiz.click()
    await button('跳过此题（不计分）').waitFor()
  }
  await input.fill('paus')
  await button('提示：首字母').click()
  await editMeaning('暂停题目')
  await page.locator('[data-sonner-toast]').filter({ hasText: '词条已保存' }).getByRole('button', { name: '撤销' }).click()
  await button('提示：音标').waitFor()
  assert.equal(await input.inputValue(), 'paus')
  await editMeaning('释义变更')
  await button('跳过此题（不计分）').click()
  await page.getByRole('heading', { name: '本轮未计分' }).waitFor()
  await page.getByText(/本轮 1 道题均已跳过，未影响学习记录/).waitFor()
  assert.equal(await page.getByText(/正确率|错题值得重练/).count(), 0)
  await page.getByText('已跳过', { exact: true }).waitFor()
  assert.equal(await button('错题重练（0）').count(), 0)
  assert.deepEqual((await readMirror(page, { flush: true })).stats, retry.stats)
  await button('再来一轮').click()
  await input.waitFor()
})
console.log('Library replacement, spelling hints, wrong answers, automatic advance and retry credit passed.')

await withBrowser(async (page, origin) => {
  const start = new Date('2025-04-25T09:00:00Z')
  await page.clock.install({ time: start })
  page.setDefaultTimeout(7000)
  await page.goto(origin)
  const button = name => page.getByRole('button', { name, exact: true })
  const quiz = button('综合抽查')
  const settings = button('设置与备份')
  await quiz.click()
  await button('近义组回忆 每组一题 · 按词计分').click()
  await settings.click()
  await page.evaluate(() => {
    const values = Object.values
    window.scopeReads = 0
    Object.values = table => {
      if (table?.alpha?.wordIds && Object.isFrozen(table)) window.scopeReads++
      return values(table)
    }
  })
  const fixture = { words: {}, groups: {}, synonymSets: {}, stats: {} }
  for (const [id, wordIds] of [['alpha', ['adapt', 'adept']], ['beta', ['bank', 'blank']]]) {
    fixture.groups[id + '-pair'] = { id: id + '-pair', wordIds, manual: true, createdAt: 1 }
    fixture.synonymSets[id] = { id, name: id, wordIds, notes: '', createdAt: 1 }
    for (const text of wordIds) {
      fixture.words[text] = { id: text, text, gloss: text, meanings: [], groupId: id + '-pair', source: 'manual', addedAt: 1 }
    }
  }
  await importAndWaitForMirror(page, 'sets.json', fixture)
  assert.equal(await page.evaluate(() => window.scopeReads), 0, 'hidden setup should not enumerate groups')
  await quiz.click()
  const scope = page.locator('#quiz-scope')
  assert.match(await scope.innerText(), /全部近义组（2）/)
  await button('听义拼写 主动回忆').click()
  await page.clock.pauseAt(new Date(start.getTime() + 60_000))
  await scope.press('a')
  assert.match(await scope.innerText(), /adapt/)
  await settings.click()
  await quiz.click()
  await scope.press('b')
  assert.match(await scope.innerText(), /adapt/, 'the unexpired prefix should search for ab')
  await page.clock.fastForward(1100)
  await scope.press('b')
  assert.match(await scope.innerText(), /bank/)
})
console.log('Hidden quiz setup defers the full menu while preserving keyboard typeahead until expiry.')

await withBrowser(async (page, origin) => {
  const ids = ['adapt', 'adept', 'apple']
  const words = Object.fromEntries(ids.map((id, i) => [id, {
    id, text: id, gloss: '词义' + i, meanings: [], groupId: i < 2 ? 'pair' : id, source: 'manual', addedAt: i + 1,
  }]))
  const fixture = {
    words, stats: {},
    groups: {
      pair: { id: 'pair', wordIds: ids.slice(0, 2), manual: true, createdAt: 1 },
      apple: { id: 'apple', wordIds: ['apple'], manual: false, createdAt: 1 },
    },
  }
  page.setDefaultTimeout(6000)
  await openSeededLibrary(page, origin, fixture)
  const button = name => page.getByRole('button', { name, exact: true })
  const quiz = button('综合抽查')
  const scope = page.locator('#quiz-scope')
  const pair = page.locator('[data-card-id=pair]')
  async function dissolvePair() {
    await pair.getByRole('button', { name: /^编辑 / }).click()
    await button('解散关系组').click()
    await page.locator('[data-slot=popover-content]').getByRole('button', { name: '解散关系组' }).click()
    await page.getByRole('dialog').waitFor({ state: 'detached' })
  }
  async function selectPair() {
    await scope.click()
    await page.getByRole('option', { name: /adapt \/ adept/ }).click()
    assert.match(await scope.innerText(), /adapt \/ adept/)
  }
  await quiz.click()
  await button('听义拼写 主动回忆').click()
  await scope.focus()
  await page.keyboard.press('a')
  assert.match(await scope.innerText(), /adapt \/ adept/, 'closed scope supports keyboard typeahead')
  await button('设置与备份').click()
  await page.locator('input[type=file]').waitFor({ state: 'attached' })
  assert.equal(await scope.isVisible(), false)
  await quiz.click()
  assert.match(await scope.innerText(), /adapt \/ adept/)
  // Removing a selected group clears the setup, even if the same group is restored while hidden.
  await button('录入与管理词汇').click()
  await dissolvePair()
  await frontNotice(page).getByRole('button', { name: '撤销' }).click()
  await pair.waitFor()
  await quiz.click()
  assert.match(await scope.innerText(), /全部单词（3）/)
  await selectPair()
  await scope.press('ArrowDown')
  await page.getByRole('option', { name: /全部单词/ }).click()
  await selectPair()
  await button('开始抽查').click()
  const input = page.getByLabel('拼写答案')
  for (let i = 1; i <= 2; i++) {
    await page.getByText('第 ' + i + ' 题', { exact: true }).waitFor()
    const prompt = await page.locator('.quiz-prompt-text').innerText()
    await input.fill(ids[Number(prompt.slice(-1))])
    await input.press('Enter')
  }
  await page.getByText('本轮成绩').waitFor()
  await button('录入与管理词汇').click()
  await pair.waitFor()
  assert.equal(await page.getByText('本轮成绩', { exact: true }).count(), 0, 'inactive summary releases the review cards')
  await dissolvePair()
  await quiz.click()
  await button('再来一轮').click()
  assert.equal(await input.count(), 0, 'dissolving a group must not silently expand the next draw to all words')
  await page.getByRole('alert').filter({ hasText: '范围已失效' }).waitFor()
  await button('返回').click()
  assert.match(await scope.innerText(), /全部单词（3）/)

  await button('设置与备份').click()
  await importAndWaitForMirror(page, 'first.json', fixture)
  await quiz.click()
  await selectPair()
  await button('设置与备份').click()
  await importAndWaitForMirror(page, 'same-ids.json', fixture)
  await quiz.click()
  assert.match(await scope.innerText(), /全部单词（3）/)
})
console.log('A removed scope cannot expand the next draw. A replacement resets a selection even if the IDs match.')

await withBrowser(async (page, origin) => {
  await page.clock.install({ time: new Date('2025-01-31T23:58:40+08:00') })
  const day = Date.parse('2025-01-31T00:00:00+08:00')
  const words = { a: { id: 'a', text: 'able', gloss: '可以', meanings: [], addedAt: 1, groupId: 'g', source: 'manual' } }
  const groups = { g: { id: 'g', wordIds: ['a'], manual: false, createdAt: 1 } }
  const stats = { a: { correct: 1, wrong: 0, level: 1, lastSeen: day, dueAt: day + 1439 * 60_000 } }
  const history = { '2025-01-31': { added: 1, reviewed: 2 }, '2025-02-01': { added: 3, reviewed: 4 } }
  await page.addInitScript(() => {
    localStorage.setItem('lexicon-daily-2025-01-31', JSON.stringify({ wotd: { word: 'january' } }))
    localStorage.setItem('lexicon-daily-2025-02-01', JSON.stringify({ wotd: { word: 'february' } }))
  })
  page.setDefaultTimeout(5000)
  await openSeededLibrary(page, origin, { words, groups, stats, activity: history })
  const metric = name => page.getByText(name, { exact: true }).locator('..').locator('dd')
  const activity = page.locator('.activity [role=img]')
  const forecast = page.locator('.review-charts .recharts-xAxis')
  await page.getByText('january', { exact: true }).waitFor()
  await activity.waitFor()
  assert.equal(await metric('到期复习').textContent(), '0')
  assert.equal(await metric('今日复习').textContent(), '2')
  assert.equal(await activity.getAttribute('aria-label'), '近14天录入1词，复习2次，学习1天')
  await page.getByRole('button', { name: '近 30 天' }).click()
  await page.clock.fastForward(35_000)
  await metric('到期复习').filter({ hasText: /^1$/ }).waitFor()
  await page.getByRole('button', { name: '综合抽查' }).click()
  await forecast.getByText('2/6', { exact: true }).first().waitFor()
  // Leave session state mounted, without a hidden history chart to update on every answer.
  assert.equal(await activity.count(), 0)
  assert.equal(await page.locator('.calendar .month').count(), 0)
  const charts = page.locator('.review-charts')
  assert.equal(await charts.locator('.recharts-line-curve').count(), 2)
  const items = charts.locator('li[data-hint]')
  assert.deepEqual(await items.evaluateAll(rows => rows.map(row => [
    row.dataset.hint, row.firstElementChild.textContent, row.lastElementChild.firstChild.textContent,
    row.lastElementChild.lastElementChild.textContent,
  ])), [
    ['等级 0 · 含尚未学习的词', '陌生', '0', '0%'],
    ['等级 1–2', '有印象', '1', '100%'],
    ['等级 3–4', '已掌握', '0', '0%'],
    ['等级 5', '已熟识', '0', '0%'],
  ])
  assert.equal(await charts.getByText('需巩固', { exact: true }).locator('..').getAttribute('data-hint'), '等级 1–4，含已掌握')
  // On focus the view must catch up without waiting for the next timer or a library edit.
  await page.clock.setSystemTime(new Date('2025-02-01T00:00:05+08:00'))
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await forecast.getByText('2/7', { exact: true }).first().waitFor()
  await page.getByRole('button', { name: '今日学习' }).click()
  await page.getByText('february', { exact: true }).waitFor()
  assert.equal(await metric('今日复习').textContent(), '4')
  assert.equal(await page.getByRole('button', { name: '近 30 天' }).getAttribute('aria-pressed'), 'true')
  assert.equal(await activity.getAttribute('aria-label'), '近30天录入4词，复习6次，学习2天')
  assert.equal(await page.locator('.calendar [aria-current="date"] [aria-label="当天已复习"]').count(), 1)
  assert.equal(await page.locator('.calendar h2').textContent(), '2025 年 2 月')
  console.log('The due count, local calendar, daily word, activity and forecast advance together.')
}, { pageOptions: { timezoneId: 'Asia/Shanghai', reducedMotion: 'reduce', viewport: { width: 1440, height: 900 } } })

await withBrowser(async (page, origin) => {
  page.setDefaultTimeout(5000)
  await page.clock.install({ time: new Date('2025-03-10T12:00:00Z') })
  await openSeededLibrary(page, origin, singleWord)
  const button = name => page.getByRole('button', { name, exact: true })
  await button('开始复习').click()
  const input = page.getByLabel('拼写答案')
  await input.fill('able')
  await page.clock.pauseAt(new Date('2025-03-10T12:01:00Z'))
  await input.press('Enter')
  assert.equal(await input.isDisabled(), true)
  await page.clock.fastForward(400)
  // Switch tabs without waiting for animation frames on the paused clock.
  await button('今日学习').evaluate(node => node.click())
  await page.getByRole('textbox', { name: '录入英文单词' }).waitFor()
  await page.clock.fastForward(349)
  await button('综合抽查').evaluate(node => node.click())
  await input.waitFor()
  assert.equal(await button('错题重练（0）').count(), 0)
  await page.clock.fastForward(1)
  await button('错题重练（0）').waitFor()
  await page.getByText('答对', { exact: true }).waitFor()
}, { pageOptions: { reducedMotion: 'reduce' } })
console.log('Switching tabs during a correct answer keeps the original 750 ms advance time.')

await withBrowser(async (page, origin) => {
  // Two distinct user requests can have the same timestamp.
  await page.clock.setFixedTime(new Date('2025-03-10T13:00:00Z'))
  page.setDefaultTimeout(3500)
  await openSeededLibrary(page, origin, singleWord)
  const button = name => page.getByRole('button', { name, exact: true })
  for (let i = 0; i < 2; i++) {
    await button('开始复习').click()
    await page.getByRole('textbox', { name: '拼写答案' }).waitFor()
    await button('结束本轮').click()
    await button('开始抽查').waitFor()
    await page.locator('.review-charts').waitFor()
    await button('今日学习').click()
    assert.equal(await page.locator('.review-charts').count(), 0)
  }
  await button('综合抽查').click()
  await button('开始抽查').waitFor()
}, { pageOptions: { reducedMotion: 'reduce' } })
console.log('A repeated review starts at the same clock time and ordinary quiz navigation stays in setup.')

await withBrowser(async (page, origin) => {
  await page.clock.setFixedTime(new Date('2025-03-10T05:00:00Z'))
  page.setDefaultTimeout(5000)
  for (const [added, reviewed, expected] of [
    [0, 0, ['录入0 词']],
    [0, 9, ['复习9 次']],
    [112, 0, ['录入112 词']],
    [2101, 34, ['录入2101 词', '复习34 次']],
  ]) {
    const activity = { '2025-03-10': { added, reviewed } }
    await openSeededLibrary(page, origin, { words: {}, groups: {}, stats: {}, activity })
    const chart = page.locator('.activity')
    const today = chart.locator('.recharts-xAxis').getByText('今天', { exact: true })
    await today.scrollIntoViewIfNeeded()
    const label = await today.boundingBox()
    const plot = await chart.locator('.recharts-wrapper').boundingBox()
    await page.mouse.move(label.x + label.width / 2, plot.y + plot.height / 2)
    const hint = chart.locator('.chart-hint')
    await hint.getByText('今天', { exact: true }).waitFor()
    assert.deepEqual(await hint.locator('p:not(:first-child)').allTextContents(), expected)
    assert.equal(await chart.locator('.recharts-bar-rectangles').count(), expected.length)
    assert.deepEqual(await chart.locator('dd').allTextContents(), [String(added), String(reviewed), added || reviewed ? '1' : '0'])
  }
}, { pageOptions: { timezoneId: 'Asia/Shanghai', reducedMotion: 'reduce' } })
console.log('Activity series, units and daily counts match sparse and empty histories.')
