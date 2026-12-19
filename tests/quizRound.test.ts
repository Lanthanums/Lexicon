import assert from 'node:assert/strict'
import test from 'node:test'
import { EMPTY } from '../src/lib/libraryDefaults'
import { finishRound, masteryResults, questionIsStale, quizPool, type RoundHistory } from '../src/lib/quizRound'
import { evaluateSynonymAttempt } from '../src/lib/quizRules'

const empty: RoundHistory = { words: [], sets: [], retries: [] }
function fixture() {
  const state = structuredClone(EMPTY)
  const ids = ['a', 'b', 'c', 'd', 'e']
  for (const id of ids) {
    state.words[id] = { id, text: id, gloss: 'meaning ' + id, meanings: [], groupId: 'g', addedAt: 1, source: 'manual' }
  }
  state.groups.g = { id: 'g', wordIds: ids, manual: true, createdAt: 1 }
  state.synonymSets.s = { id: 's', name: 'example', notes: 'hidden', wordIds: [...ids], createdAt: 2 }
  state.customSets = { x: { ...state.synonymSets.s, id: 'x', wordIds: ['a', 'b'] } }
  return state
}

test('draws share scope counts, unique labels, progressive credit and fallback', () => {
  const state = fixture()
  const pool = quizPool(state)
  const options = { scope: 'custom:x', count: 'all' }
  assert.equal(pool.available('mixed', options.scope), 2)
  assert.equal(pool.available('spell', 'group:missing'), 5)
  assert.equal(pool.available('spell', 'custom:missing'), 0)
  const qs = pool.draw({ ...options, mode: 'progressive' })
  assert.deepEqual(qs.map(q => q.mode), ['zh2en', 'en2zh', 'spell', 'spell'])
  for (const q of qs.slice(0, 2)) {
    assert.equal(new Set(q.options?.map(o => o.label)).size, 4)
    assert.deepEqual(masteryResults({ q, given: q.answer, correct: true }), [])
    assert.deepEqual(masteryResults({ q, given: 'x', correct: false }), [{ wordId: q.wordId, correct: false }])
  }
  assert.deepEqual(pool.draw({ mode: 'mixed', scope: 'all', count: '3' }).map(q => q.mode), ['zh2en', 'en2zh', 'spell'])
  for (const word of Object.values(state.words)) word.gloss = 'same'
  assert.ok(quizPool(state).draw({ ...options, mode: 'en2zh' }).every(q => q.mode === 'spell'))
})

test('a revealed spelling counts as a miss, intermediate hints suppress positive credit', () => {
  const state = fixture()
  const [q] = quizPool(state).draw({ mode: 'spell', scope: 'all', count: '1' })
  const pass = { q, given: q.answer, correct: true }
  assert.deepEqual([0, 1, 2, 3].map(hintUsed => masteryResults({ ...pass, hintUsed })[0]?.correct), [true, undefined, undefined, false])
  assert.equal(masteryResults({ ...pass, hintUsed: 1, correct: false })[0].correct, false)
  const missed = { ...pass, hintUsed: 1 }
  const history = finishRound(empty, [missed, missed, { ...pass, skipped: true }])
  assert.deepEqual(history.retries, [missed])
  assert.deepEqual(finishRound(history, [pass]), { words: [q.wordId], sets: [], retries: [] })
  assert.equal(quizPool(state).draw({ mode: 'spell', scope: 'all', count: 'all' }, history).length, 4)
  delete state.words[q.wordId!]
  assert.equal(questionIsStale(state, q), true)
  assert.deepEqual(quizPool(state).retry(history.retries), [])
})

test('passing a partial synonym set still queues it, and retries read current members', () => {
  const state = fixture()
  const config = { mode: 'synonym', scope: 'set:s', count: 'all' } as const
  const [q] = quizPool(state).draw(config)
  assert.equal(questionIsStale(state, q), false)
  const synonym = evaluateSynonymAttempt(['a', 'b', 'c', 'd'], q.members!)
  const answer = { q, given: '', correct: synonym.passed, synonym }
  assert.equal(answer.correct, true)
  assert.deepEqual(masteryResults(answer).map(r => r.correct), [true, true, true, true, false])
  const history = finishRound(empty, [answer])
  assert.deepEqual(history.sets, ['s'])
  assert.deepEqual(quizPool(state).draw(config, history), [])
  state.synonymSets.s.wordIds.reverse()
  assert.equal(questionIsStale(state, q), true)
  assert.equal(quizPool(state).retry(history.retries)[0].members?.[0].id, 'e')
  state.synonymSets.s.wordIds = ['a']
  assert.deepEqual(quizPool(state).retry(history.retries), [])
})
