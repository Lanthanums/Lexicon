import assert from 'node:assert/strict'
import test from 'node:test'
import { emptyLibrary } from '../src/lib/libraryDefaults'
import { finishRound, masteryResults, questionIsStale, quizPool, scoreRound, type RoundHistory } from '../src/lib/quizRound'
import { evaluateSynonymAttempt } from '../src/lib/quizRules'

const empty: RoundHistory = { words: [], sets: [], retries: [] }
function fixture() {
  const state = emptyLibrary()
  const ids = ['a', 'b', 'c', 'd', 'e']
  for (const id of ids) {
    state.words[id] = { id, text: id, gloss: 'meaning ' + id, meanings: [], groupId: 'g', addedAt: 1, source: 'manual' }
  }
  state.groups.g = { id: 'g', wordIds: ids, manual: true, createdAt: 1 }
  state.synonymSets.s = { id: 's', name: 'example', notes: 'hidden', wordIds: [...ids], createdAt: 2 }
  state.customSets = { x: { ...state.synonymSets.s, id: 'x', wordIds: ['a', 'b'] } }
  return state
}

test('a retained quiz pool reads the newest scheduling priorities at each draw', () => {
  const state = fixture()
  const due = { level: 1, correct: 0, wrong: 1, lastSeen: 1, dueAt: 2 }
  const config = { mode: 'spell', scope: 'all', count: '1' } as const
  state.synonymSets.s.wordIds = ['a', 'b']
  state.synonymSets.t = { ...state.synonymSets.s, id: 't', wordIds: ['c', 'd'] }
  const pool = quizPool(state)
  for (const [wordId, setId] of [['a', 's'], ['c', 't']]) {
    const stats = { [wordId]: due }
    const [word] = pool.draw(config, stats)
    assert.equal(word.mode, 'spell')
    assert.equal(word.wordId, wordId)
    const [set] = pool.draw({ ...config, mode: 'synonym' }, stats)
    assert.equal(set.mode, 'synonym')
    assert.equal(set.setId, setId)
  }
})

test('draws share scope counts, unique labels, progressive credit and fallback', () => {
  const state = fixture()
  const pool = quizPool(state)
  const options = { scope: 'custom:x', count: 'all' }
  assert.equal(pool.available('mixed', options.scope), 2)
  assert.equal(pool.available('spell', 'group:missing'), 5)
  assert.equal(pool.available('spell', 'custom:missing'), 0)
  const qs = pool.draw({ ...options, mode: 'progressive' }, state.stats)
  assert.deepEqual(qs.map(q => q.mode), ['zh2en', 'en2zh', 'spell', 'spell'])
  for (const q of qs.slice(0, 2)) {
    assert.ok('options' in q)
    assert.equal(new Set(q.options.map(o => o.label)).size, 4)
    assert.deepEqual(masteryResults({ q, given: q.answer, correct: true }), [])
    assert.deepEqual(masteryResults({ q, given: 'x', correct: false }), [{ wordId: q.wordId, correct: false }])
  }
  assert.deepEqual(pool.draw({ mode: 'mixed', scope: 'all', count: '3' }, state.stats).map(q => q.mode), ['zh2en', 'en2zh', 'spell'])
  for (const word of Object.values(state.words)) word.gloss = 'same'
  assert.ok(quizPool(state).draw({ ...options, mode: 'en2zh' }, state.stats).every(q => q.mode === 'spell'))
})

test('a revealed spelling counts as a miss, intermediate hints suppress positive credit', () => {
  const state = fixture()
  const [q] = quizPool(state).draw({ mode: 'spell', scope: 'all', count: '1' }, state.stats)
  assert.equal(q.mode, 'spell')
  const pass = { q, given: q.answer, correct: true }
  assert.deepEqual([0, 1, 2, 3].map(hintUsed => masteryResults({ ...pass, hintUsed })[0]?.correct), [true, undefined, undefined, false])
  assert.equal(masteryResults({ ...pass, hintUsed: 1, correct: false })[0].correct, false)
  const missed = { ...pass, hintUsed: 1 }
  const history = finishRound(empty, [missed, missed, { ...pass, skipped: true }])
  assert.deepEqual(history.retries, [missed])
  assert.deepEqual(finishRound(history, [pass]), { words: [q.wordId], sets: [], retries: [] })
  assert.equal(quizPool(state).draw({ mode: 'spell', scope: 'all', count: 'all' }, state.stats, history).length, 4)
  delete state.words[q.wordId]
  assert.equal(questionIsStale(state, q), true)
  assert.deepEqual(quizPool(state).retry(history.retries), [])
})

test('passing a partial synonym set still queues it, and retries read current members', () => {
  const state = fixture()
  const config = { mode: 'synonym', scope: 'set:s', count: 'all' } as const
  const [q] = quizPool(state).draw(config, state.stats)
  assert.equal(questionIsStale(state, q), false)
  assert.equal(q.mode, 'synonym')
  const synonym = evaluateSynonymAttempt(['a', 'b', 'c', 'd'], q.members)
  const answer = { q, given: '', correct: synonym.passed, synonym }
  assert.equal(answer.correct, true)
  assert.deepEqual(masteryResults(answer).map(r => r.correct), [true, true, true, true, false])
  const history = finishRound(empty, [answer])
  assert.deepEqual(history.sets, ['s'])
  assert.deepEqual(quizPool(state).draw(config, state.stats, history), [])
  state.synonymSets.s.wordIds.reverse()
  assert.equal(questionIsStale(state, q), true)
  const [retry] = quizPool(state).retry(history.retries)
  assert.equal(retry.mode, 'synonym')
  assert.equal(retry.members[0].id, 'e')
  state.synonymSets.s.wordIds = ['a']
  assert.deepEqual(quizPool(state).retry(history.retries), [])
})

test('distractors preserve shuffled peers, the strongest distinct labels and original order on ties', () => {
  const state = emptyLibrary()
  const rows = [
    ['prompt', 'fare', '费用'], ['peer', 'wrong', '已有组员'],
    ['distant', 'telephone', '关心'], ['short', 'sky', '天空'],
    ['closer', 'care', '关心'], ['tied', 'dare', '敢于'], ['later', 'mare', '母马'],
    ['duplicate', 'rare', '费用'],
  ]
  for (const [id, text, gloss] of rows) {
    const groupId = id === 'peer' ? 'prompt' : id
    state.words[id] = { id, text, gloss, groupId, source: 'manual', meanings: [], addedAt: 1 }
    state.groups[groupId] ??= { id: groupId, manual: false, createdAt: 1, wordIds: [] }
    state.groups[groupId].wordIds.push(id)
  }
  state.customSets = { x: { id: 'x', name: 'quiz', notes: '', wordIds: ['prompt', 'peer'], createdAt: 1 } }
  const round = quizPool(state).draw({ mode: 'en2zh', count: 'all', scope: 'custom:x' }, state.stats)
  const prompt = round.find(q => q.mode !== 'synonym' && q.wordId === 'prompt')
  assert.ok(prompt && 'options' in prompt)
  assert.deepEqual(prompt.options.map(option => option.id).sort(), ['closer', 'peer', 'prompt', 'tied'])
})

test('fallback keeps the peer shuffle but skips ranking a pool with too few labels', t => {
  const state = fixture()
  let reads = 0
  for (const id of ['f', 'h']) {
    state.words[id] = {
      ...state.words.a, id, text: id, groupId: id,
      get phonetic() { reads++; return undefined },
    }
    state.groups[id] = { id, wordIds: [id], manual: false, createdAt: 2 }
  }
  for (const word of Object.values(state.words)) word.gloss = '重复'
  const random = t.mock.method(Math, 'random', () => 0)
  const questions = quizPool(state).draw({ mode: 'en2zh', scope: 'custom:x', count: 'all' }, state.stats)
  assert.deepEqual(questions.map(q => q.mode), ['spell', 'spell'])
  // Two scheduling draws and three random swaps among four peers for each word.
  assert.equal(random.mock.callCount(), 8)
  assert.equal(reads, 0)
})

test('a round fixes every shuffle at draw time and ranks only the options it reads', t => {
  const state = emptyLibrary()
  let scans = 0
  for (const id of ['bay', 'day', 'hay', 'pay', 'play', 'way']) {
    state.words[id] = {
      id, text: id, groupId: id, addedAt: 1, source: 'manual', gloss: '释义 ' + id, meanings: [],
      get phonetic() { scans++; return undefined },
    }
    state.groups[id] = { id, wordIds: [id], manual: false, createdAt: 2 }
  }
  const random = t.mock.method(Math, 'random', () => 0)
  const questions = quizPool(state).draw({ mode: 'zh2en', scope: 'all', count: 'all' }, state.stats)
  const [first, second] = questions
  assert.ok('options' in first && 'options' in second)
  assert.equal(random.mock.callCount(), 24)
  assert.equal(scans, 0)
  // Reading out of sequence must not reshuffle the answers or score an option twice.
  const options = second.options
  assert.deepEqual(options.map(o => o.id), ['bay', 'hay', 'pay', 'day'])
  const once = scans
  assert.ok(once > 0)
  assert.equal(second.options, options)
  assert.equal(scans, once)
  assert.deepEqual(first.options.map(o => o.id), ['day', 'hay', 'pay', 'bay'])
  assert.equal(random.mock.callCount(), 24)
})

test('only valid groups are selectable and each quiz scope counts the same items it draws', () => {
  const state = fixture()
  const pool = quizPool(state)
  assert.deepEqual(pool.scopeChoices('mixed'), [
    { value: 'all', label: '全部单词（5）' },
    { value: 'group:g', label: 'a / b / c …（5）' },
    { value: 'custom:x', label: '自定义组 · example（2）' },
  ])
  assert.deepEqual(pool.scopeChoices('synonym'), [
    { value: 'all', label: '全部近义组（1）' },
    { value: 'set:s', label: '近义组 · example（5 词）' },
  ])
  for (const mode of ['spell', 'synonym'] as const) {
    for (const { value: scope } of pool.scopeChoices(mode)) {
      const questions = pool.draw({ mode, scope, count: 'all' }, state.stats)
      assert.equal(questions.length, pool.available(mode, scope))
    }
  }
  state.groups.g.wordIds = ['b']
  state.synonymSets.s.wordIds = ['c', 'gone']
  delete state.customSets
  const updated = quizPool(state)
  assert.deepEqual(updated.scopeChoices('mixed').map(item => item.value), ['all'])
  assert.deepEqual(updated.scopeChoices('synonym').map(item => item.value), ['all'])
})

test('a closed scope resolves the same option without reading other groups or expanding a missing ID', () => {
  const state = fixture()
  const pool = quizPool(state)
  const ids = ['all', 'group:g', 'custom:x', 'set:s', 'group:missing', 'custom:missing', 'set:missing',
    'group:constructor', 'custom:toString', 'set:__proto__', 'unknown']
  for (const mode of ['mixed', 'synonym'] as const) {
    const choices = pool.scopeChoices(mode)
    for (const value of ids) {
      assert.deepEqual(pool.scopeChoices(mode, value), choices.filter(item => item.value === value))
    }
  }

  const single = { ...state.groups.g, kind: 'single' as const, id: 'single' }
  state.groups.single = single
  state.synonymSets.s.wordIds = ['gone', 'b']
  const updated = quizPool(state)
  assert.deepEqual(updated.scopeChoices('spell', 'group:single'), [])
  assert.deepEqual(updated.scopeChoices('synonym', 'set:s'), [])

  const unused = () => { throw new Error('unrelated table was read') }
  const local = quizPool({
    ...state,
    groups: new Proxy(state.groups, { ownKeys: unused }),
    customSets: new Proxy(state.customSets!, { ownKeys: unused }),
    synonymSets: new Proxy(state.synonymSets, { ownKeys: unused }),
    words: new Proxy(state.words, { ownKeys: unused }),
  })
  assert.equal(local.scopeChoices('spell', 'group:g')[0].label, 'a / b / c …（5）')
  assert.equal(local.available('spell', 'custom:x'), 2)
  assert.equal(local.available('synonym', 'set:s'), 0)
})

test('choice phonetics, spelling hints and group prompts use their own data', () => {
  const state = fixture()
  for (const word of Object.values(state.words)) word.phonetic = '/test/'
  const pool = quizPool(state)
  for (const mode of ['zh2en', 'en2zh', 'spell'] as const) {
    const [q] = pool.draw({ mode, scope: 'all', count: '1' }, state.stats)
    assert.equal(q.mode, mode)
    assert.equal(q.phonetic, mode === 'zh2en' ? undefined : '/test/')
    assert.equal('options' in q, mode !== 'spell')
    assert.equal(questionIsStale(state, q), false)
    const previous = state.words[q.wordId].gloss
    state.words[q.wordId].gloss = 'changed'
    assert.equal(questionIsStale(state, q), true)
    state.words[q.wordId].gloss = previous
  }
  const [q] = pool.draw({ mode: 'synonym', scope: 'all', count: '1' }, state.stats)
  assert.equal(q.mode, 'synonym')
  assert.equal(q.prompt, '近义组 · example')
  assert.equal('answer' in q, false)
  state.synonymSets.s.name = 'new'
  assert.equal(questionIsStale(state, q), true)
})

test('running and final grades count hinted passes but ignore skipped attempts entirely', () => {
  const state = fixture()
  const [q] = quizPool(state).draw({ mode: 'spell', scope: 'all', count: '1' }, state.stats)
  const pass = { q, given: 'a', correct: true }
  const skipped = { ...pass, skipped: true, hintUsed: 1 }
  assert.deepEqual(scoreRound([skipped]), {
    answers: [skipped], answered: 0, correct: 0, skipped: 1, percent: 0, hinted: false,
  })
  const records = [skipped, pass, { ...pass, correct: false }, { ...pass, hintUsed: 1 }]
  const result = scoreRound(records)
  assert.equal(result.answers, records)
  assert.deepEqual(result, { answers: records, answered: 3, correct: 2, skipped: 1, percent: 67, hinted: true })
})
