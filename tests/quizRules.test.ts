import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  checkSpelling,
  evaluateSynonymAttempt,
  isPassingSynonymScore,
  mergeExcluded,
  normalizeAnswer,
  requiredCorrect,
  nextSpellHint,
  SPELL_HINT_LIMIT,
  spellHintView,
  synonymWordResults,
  type SynonymMember,
} from '../src/lib/quizRules'

const members: SynonymMember[] = [
  { id: '1', text: 'big' },
  { id: '2', text: 'large' },
  { id: '3', text: 'huge' },
]

test('normalization trims, lowercases and preserves a meaningful spelling check', () => {
  assert.equal(normalizeAnswer('  Serene  '), 'serene')
  assert.equal(normalizeAnswer('Don’t'), "don't")
  assert.equal(normalizeAnswer('  a   b '), 'a b')
  assert.equal(checkSpelling(' SERENE ', 'serene'), true)
  assert.equal(checkSpelling('serene.', 'serene'), false)
  assert.equal(checkSpelling('', 'serene'), false)
})

test('pass rule: up to three needs all; four or more needs ceil(80%)', () => {
  assert.equal(requiredCorrect(0), 0)
  assert.equal(requiredCorrect(1), 1)
  assert.equal(requiredCorrect(2), 2)
  assert.equal(requiredCorrect(3), 3)
  assert.equal(requiredCorrect(4), 4)
  assert.equal(requiredCorrect(5), 4)
  assert.equal(requiredCorrect(6), 5)
  assert.equal(requiredCorrect(7), 6)
  assert.equal(requiredCorrect(8), 7)
  assert.equal(isPassingSynonymScore(4, 5), true)
  assert.equal(isPassingSynonymScore(3, 5), false)
  assert.equal(isPassingSynonymScore(3, 3), true)
  assert.equal(isPassingSynonymScore(2, 3), false)
})

test('unordered inputs match members; repeated words never create extra points', () => {
  const result = evaluateSynonymAttempt([' HUGE ', 'big', 'big'], members)
  assert.equal(result.correct, 2)
  assert.equal(result.missing, 1)
  assert.equal(result.wrong, 0)
  assert.equal(result.filled, 3)
  assert.equal(result.required, 3)
  assert.equal(result.passed, false)
  assert.deepEqual(result.duplicates, ['big'])
  const big = result.entries.find((entry) => entry.wordId === '1')!
  const large = result.entries.find((entry) => entry.wordId === '2')!
  const huge = result.entries.find((entry) => entry.wordId === '3')!
  assert.equal(big.verdict, 'correct')
  assert.equal(big.given, 'big')
  assert.equal(large.verdict, 'missing')
  assert.equal(huge.verdict, 'correct')
  assert.equal(huge.given, ' HUGE ')
})

test('a group of five can pass with four correct and one misspelled word', () => {
  const five: SynonymMember[] = [
    { id: 'a', text: 'alpha' },
    { id: 'b', text: 'bravo' },
    { id: 'c', text: 'charlie' },
    { id: 'd', text: 'delta' },
    { id: 'e', text: 'echo' },
  ]
  const result = evaluateSynonymAttempt(
    ['alpha', 'BRAVO', 'charlie', 'delta', 'zzzz'],
    five,
  )
  assert.equal(result.correct, 4)
  assert.equal(result.required, 4)
  assert.equal(result.passed, true)
  assert.equal(result.extraWrong.length, 1)
  assert.equal(result.entries.find((entry) => entry.wordId === 'e')?.verdict, 'missing')
})

test('misspellings are attributed for review but never count as correct', () => {
  const three: SynonymMember[] = [
    { id: 'a', text: 'accommodate' },
    { id: 'b', text: 'achieve' },
    { id: 'c', text: 'acquire' },
  ]
  const result = evaluateSynonymAttempt(['accomodate', 'achive', 'acquire'], three)
  assert.equal(result.correct, 1)
  assert.equal(result.wrong, 2)
  assert.equal(result.missing, 0)
  assert.equal(result.passed, false)
  assert.equal(result.entries[0].verdict, 'wrong')
  assert.equal(result.entries[0].given, 'accomodate')
  assert.equal(result.entries[1].verdict, 'wrong')
  assert.equal(result.entries[2].verdict, 'correct')
  const perWord = synonymWordResults(result)
  assert.deepEqual(
    perWord.map((item) => [item.wordId, item.correct]),
    [
      ['a', false],
      ['b', false],
      ['c', true],
    ],
  )
})

test('identical imported spellings consume distinct slots in member order before becoming duplicates', () => {
  const group = [{ id: 'old', text: 'Tea’s' }, { id: 'new', text: "TEA'S" }]
  const result = evaluateSynonymAttempt(['  tea‘s ', 'Tea’s', "tea'S", '  '], group)
  assert.equal(result.filled, 3)
  assert.deepEqual(result.entries.map(item => [item.wordId, item.given]), [['old', '  tea‘s '], ['new', 'Tea’s']])
  assert.deepEqual(result.duplicates, ["tea'S"])
  assert.deepEqual(result.extraWrong, [])
})

test('review uses ordinary edits and settles equal misspellings by input and member order', () => {
  const evaluate = (inputs: string[], words: string[]) =>
    evaluateSynonymAttempt(inputs, words.map((text, i) => ({ id: String(i), text })))
  // Transposing two letters costs two here. The shape matcher would score that as one.
  const adjacent = evaluate(['abdc'], ['abcd', 'abde'])
  assert.deepEqual(adjacent.entries.map(item => item.given), ['', 'abdc'])
  const ties = evaluate(['AX ', 'ay', 'a'.repeat(20000)], ['ab', 'ac'])
  assert.deepEqual(ties.entries.map(item => item.given), ['AX ', 'ay'])
  assert.deepEqual(ties.extraWrong, ['a'.repeat(20000)])
  assert.equal(ties.wrong, 2)
  assert.deepEqual(evaluate(['ax', 'ab'], ['ab', 'ac']).entries.map(item => item.given), ['ab', 'ax'])
  assert.deepEqual(evaluate(['axx', 'abx'], ['abc', 'xyx']).entries.map(item => item.given), ['abx', 'axx'])
  assert.deepEqual(evaluate(['ax', 'ax'], ['ab', 'ac']).entries.map(item => item.given), ['ax', 'ax'])
})

test('a later and closer input can claim an earlier candidate without losing the next match', () => {
  const members = [{ id: 'a', text: 'aaaaaa' }, { id: 'b', text: 'aaabbb' }]
  // The first input was two edits from a. Once a is taken it must be reconsidered at three.
  const review = evaluateSynonymAttempt(['aaaaxx', 'aaaaax', 'unrelated'], members)
  assert.deepEqual(review.entries.map(item => item.given), ['aaaaax', 'aaaaxx'])
  assert.deepEqual(review.extraWrong, ['unrelated'])
})

test('two identical boxes only fill one member', () => {
  const result = evaluateSynonymAttempt(['big', 'big'], members.slice(0, 2))
  assert.equal(result.correct, 1)
  assert.equal(result.missing, 1)
  assert.equal(result.required, 2)
  assert.equal(result.passed, false)
  assert.equal(result.duplicates.length, 1)
})

test('the action names the next hint and stays disabled after the reveal', () => {
  const actions = ['提示：首字母', '提示：音标', '提示：完整单词', '已显示完整单词']
  assert.equal(SPELL_HINT_LIMIT, actions.length - 1)
  let level = 0
  for (const [index, action] of actions.entries()) {
    const view = spellHintView(level, '  able  ', '  /ˈeɪ.bəl/  ')
    assert.equal(view.level, index)
    assert.equal(view.action, action)
    assert.equal(view.revealed, index === SPELL_HINT_LIMIT)
    assert.equal(view.text, [null, '首字母是 “a”', '音标：/ˈeɪ.bəl/', '完整单词：able'][index])
    level = nextSpellHint(level)
  }
  assert.equal(level, SPELL_HINT_LIMIT)
  assert.deepEqual(spellHintView(2, 'able', '  '), spellHintView(2, 'able'))
})

test('three escalating spelling hints never expose a length oracle', () => {
  const first = spellHintView(1, 'serene', '/səˈriːn/')
  assert.match(first.text ?? '', /s/)
  assert.ok(!(first.text ?? '').includes('6'))
  const second = spellHintView(2, 'serene', '/səˈriːn/')
  assert.match(second.text ?? '', /音标/)
  const noPhonetic = spellHintView(2, 'serene')
  assert.equal(noPhonetic.phoneticAvailable, false)
  assert.match(noPhonetic.text ?? '', /没有收录音标/)
  const full = spellHintView(3, 'serene')
  assert.equal(full.revealed, true)
  assert.match(full.text ?? '', /serene/)
})

test('round exclusions accumulate and can be cleared by returning to setup', () => {
  const first = mergeExcluded([], ['a', 'b'])
  const second = mergeExcluded(first, ['b', 'c'])
  assert.deepEqual([...second].sort(), ['a', 'b', 'c'])
  assert.deepEqual([...mergeExcluded(second, [])].sort(), ['a', 'b', 'c'])
  assert.deepEqual([...mergeExcluded([], [])], [])
})
