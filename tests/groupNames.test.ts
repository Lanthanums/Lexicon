import { emptyLibrary } from '../src/lib/libraryDefaults'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  coreGloss,
  groupTitle,
  userNotes,
  editableName,
  cardHeading,
  storedGroupName,
  titleWithoutKind,
} from '../src/lib/groupNames'
import type { Word } from '../src/types/index'
const gloss = '（尤指《圣经》中耶稣所讲的）（道德或宗教）寓言'
const word: Word = { id: 'p', text: 'parable', gloss, meanings: [], groupId: 'p', addedAt: 1, source: 'api' }
test('real dictionary qualifiers produce a concise group title and never rewrite the definition', () => {
  assert.equal(coreGloss(gloss), '寓言')
  assert.equal(groupTitle('synonym', { name: gloss + ' · 近义词' }, [word]), '近义组 · 寓言')
  assert.equal(word.gloss, gloss)
  assert.equal(groupTitle('synonym', { name: '近义组 · 寓言' }, [word]), '近义组 · 寓言')
})
test('nested balanced qualifiers and POS prefixes are handled; unmatched prefixes and explicit human labels survive', () => {
  assert.equal(coreGloss('n. (especially (religious) stories) （道德）寓言；故事'), '寓言')
  assert.equal(coreGloss('【法律】（美）产权，财产'), '产权')
  assert.equal(coreGloss('(未闭合的限定语'), '(' + '未闭合的限定语')
  assert.equal(
    groupTitle('synonym', { name: '旅行中的表达', nameSource: 'manual' }, [word]),
    '近义组 · 旅行中的表达',
  )
  assert.equal(userNotes('来源：Open English WordNet 2025 · id\n义项：example'), '')
  assert.equal(userNotes('来源：我的课堂笔记'), '来源：我的课堂笔记')
})

test('automatic titles keep 24 Unicode code points and at most 20 leading qualifiers', () => {
  const label = '组'.repeat(23) + '𠮷'
  assert.equal(coreGloss('〔术语〕：' + label + '。；第二义'), label)
  assert.equal(coreGloss('n. ' + label + '又一字'), label + '…')
  assert.equal(coreGloss('（美）'.repeat(21) + '释义'), '（美）释义')
  assert.equal(coreGloss('(a【b)】未闭合;后续'), '(a【b)】未闭合')
  assert.equal(coreGloss(' 【限定】 （说明） '), '')
})

test('cards and editor hide generated names while preserving the manual title', () => {
  const title = '近义组 · 最新释义'
  for (const group of [
    undefined,
    { name: '自动', nameSource: 'auto' as const },
    { name: '寓言 • 近义词群' },
  ]) {
    assert.equal(editableName(group), '')
    assert.equal(cardHeading(group, title), '')
  }
  const manual = { name: '  近义词群：最新释义 ' }
  assert.equal(editableName(manual), '最新释义')
  assert.equal(cardHeading(manual, title), '最新释义')
  assert.equal(titleWithoutKind('近义组长'), '近义组长')
  assert.equal(titleWithoutKind('自定义组 · 近义组长'), '近义组长')
})

test('only an actual title edit assigns an origin to an inherited label', () => {
  const state = { ...emptyLibrary(), words: { p: word } }
  const generated = { name: '寓言', nameSource: 'auto' }
  assert.deepEqual(storedGroupName(state, 'synonym', ['p'], {}), generated)
  assert.deepEqual(storedGroupName(state, 'shape', ['p'], {}), { name: '', nameSource: 'auto' })
  for (const name of ['近义组长', '自定义组-词组', '近义词群：标题', '近义组：称呼 · 近义词']) {
    assert.deepEqual(storedGroupName(state, 'synonym', ['p'], { name }), { name, nameSource: undefined })
    assert.deepEqual(storedGroupName(state, 'synonym', ['p'], { name }, ''), generated)
    assert.deepEqual(storedGroupName(state, 'custom', ['p'], {}, name), { name, nameSource: 'manual' })
  }
  assert.equal(editableName({ name: '近义组长' }), '近义组长')
  assert.equal(groupTitle('custom', { name: '自定义组长' }, [word]), '自定义组 · 自定义组长')
})

test('an explicit title outranks generated punctuation and prefixes in every relation', () => {
  for (const name of ['bustle / rustle', '近义组长', '自定义组 · 本周', '寓言 · 近义词']) {
    const group = { name, nameSource: 'manual' as const }
    assert.equal(editableName(group), name)
    for (const kind of ['custom', 'shape', 'synonym'] as const) {
      assert.deepEqual(storedGroupName({ words: { p: word } }, kind, ['p'], group), group)
      assert.equal(cardHeading(group, groupTitle(kind, group, [word])), name)
    }
  }
  for (const kind of ['shape', 'custom'] as const) {
    const title = groupTitle(kind, { name: 'old / members', nameSource: 'auto' }, [word, { ...word, text: 'parable2' }])
    assert.equal(titleWithoutKind(title), 'parable / parable2')
  }
})
