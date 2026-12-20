import assert from 'node:assert/strict'
import { test } from 'node:test'
import { learningProgress, readThresholdSuggestion, recordSuggestion, suggestThreshold, thresholdRequest } from '../src/lib/learn'
import { emptyLibrary } from '../src/lib/libraryDefaults'

test('learning cadence handles exact boundaries and multi-add jumps', () => {
  assert.deepEqual(learningProgress(0), { cycle: 0, untilNext: 50 })
  assert.deepEqual(learningProgress(49), { cycle: 0, untilNext: 1 })
  assert.deepEqual(learningProgress(50), { cycle: 1, untilNext: 50 })
  assert.deepEqual(learningProgress(103), { cycle: 2, untilNext: 47 })
})

test('learner sees a bounded recent sample without personal annotations', () => {
  const state = emptyLibrary()
  for (let i = 0; i < 301; i++) {
    const id = 'w' + i
    state.words[id] = { id, text: id, groupId: 'g' + (i % 2), phonetic: '/x/',
      usageNote: 'private', gloss: 'private', meanings: [], source: 'manual', addedAt: i }
  }
  const input = thresholdRequest(state)
  assert.equal(input.words.length, 300)
  assert.deepEqual(input.words[0], { text: 'w1', groupId: 'g1', phonetic: '/x/' })
  assert.equal(input.words.at(-1)?.text, 'w300')
  state.words.w0.text = 'outside'
  state.words.w1.usageNote = 'updated annotation'
  assert.equal(thresholdRequest(state, input), input)
  for (const patch of [{ groupId: 'other' }, { text: 'updated' }, { phonetic: undefined }]) {
    const words = { ...state.words, w1: { ...state.words.w1, ...patch } }
    assert.notEqual(thresholdRequest({ ...state, words }, input), input)
  }
  const { w1, ...rest } = state.words
  assert.notEqual(thresholdRequest({ ...state, words: { ...rest, w1 } }, input), input)
  const settings = { ...state.settings, threshold: .8 }
  assert.notEqual(thresholdRequest({ ...state, settings }, input), input)
  const result = recordSuggestion(state.learning, input, null, 100)
  assert.equal(result.traces[0].groupCount, 2)
  assert.equal(result.traces[0].ack, true)
  assert.equal(result.traces[0].suggested, state.settings.threshold)
  assert.equal(state.learning.traces.length, 0)
})

test('only a valid current suggestion or explicit null can enter the learning history', () => {
  assert.equal(readThresholdSuggestion(null), null)
  for (const [suggested, f1] of [[.5, 0], [.73, .54], [.95, 1]]) {
    const value = { suggested, f1, positivePairs: 1 }
    assert.deepEqual(readThresholdSuggestion(value), value)
  }
  const valid = { suggested: .7, f1: .4, positivePairs: 2 }
  const invalid = [
    undefined, [], {}, '0.7', false,
    ...[null, .49, .96, NaN, Infinity, '.7'].map(suggested => ({ ...valid, suggested })),
    ...[undefined, -1, 1.01, NaN, Infinity, '.4'].map(f1 => ({ ...valid, f1 })),
    ...[0, -1, 1.1, Infinity, NaN, '1', Number.MAX_SAFE_INTEGER + 1].map(positivePairs => ({ ...valid, positivePairs })),
  ]
  for (const value of invalid) assert.throws(() => readThresholdSuggestion(value), /阈值学习结果无效/)
})

test('suggestions record all results, notify only material changes, and cap history', () => {
  const state = emptyLibrary()
  const input = thresholdRequest(state)
  let learning = state.learning
  for (let i = 0; i < 21; i++) {
    learning = recordSuggestion(learning, input, { suggested: i === 20 ? .8 : .71, f1: 1, positivePairs: 1 }, i)
  }
  assert.equal(learning.traces.length, 20)
  assert.equal(learning.traces[0].at, 20)
  assert.equal(learning.traces[0].ack, false)
  assert.equal(learning.traces[1].ack, true)
  assert.equal(learning.traces.at(-1)?.at, 1)
})

test('threshold search uses homophones and transitive shape components, with ties near the current setting', () => {
  const words = ['adopt', 'adept', 'adapt', 'adapts', 'sew', 'so', 'sewer', 'slow'].map((text, i) => ({
    text, groupId: i < 4 ? 'first' : i < 6 ? 'second' : text, phonetic: i === 4 || i === 5 ? '/səʊ/' : undefined,
  }))
  assert.equal(suggestThreshold(words.slice(0, 7), .7), null)
  assert.equal(suggestThreshold(words.map(w => ({ ...w, groupId: w.text })), .7), null)
  assert.deepEqual(suggestThreshold(words, .7), { suggested: .7, f1: 1, positivePairs: 7 })
})

test('pairwise F1 accounts for both kinds of partial overlap and breaks midpoint ties in ascending order', () => {
  const groups = ['1:a', '1:a', 'b', 'a', 'b', ':', ':', ':']
  const sample = ['adopt', 'adapt', 'adept', 'adapts', 'sew', 'so', 'sewer', 'slow']
    .map((text, i) => ({ text, groupId: groups[i] }))
  // Four true positives among 12 predicted and five known pairs.
  assert.deepEqual(suggestThreshold(sample, .95), { suggested: .5, f1: 8 / 17, positivePairs: 5 })
  // Equal pronunciation links all 28 pairs at every threshold. Five pairs agree.
  assert.deepEqual(suggestThreshold(sample.map(word => ({ ...word, phonetic: '/x/' })), .785), {
    suggested: .78, f1: 10 / 33, positivePairs: 5,
  })
})
