import assert from 'node:assert/strict'
import { test } from 'node:test'
import { clusterWords, prepareSpelling, shapeScore, similarityScore, spellingMetrics } from '../src/lib/similarity'

test('spelling metrics keep adjacent swaps distinct from contiguous matches', () => {
  for (const [a, b, distance, longest] of [
    ['abdc', 'abcd', 1, 2],
    ['ab', 'bac', 2, 1],
    ['CA', 'ABC', 3, 1],
    ['abc', 'axbyc', 2, 1],
    ['abcxyz', 'xyzdef', 6, 3],
    ['aaa', 'aaaaa', 2, 3],
    ['🐈🚦', '😺🚦', 1, 2],
    ['', 'a', 1, 0],
    ['a'.repeat(20000), 'ab', 19999, 1],
  ] as const) {
    assert.deepEqual(spellingMetrics(a, b), { distance, longest })
    assert.deepEqual(spellingMetrics(b, a), { distance, longest })
  }
})

test('pruning preserves every qualifying exact score including repeats and the shared prefix boost', () => {
  const samples = ['a', 'abb', 'affluent', 'effluent', 'lethal', 'leather', 'catholic', 'cat', 'a'.repeat(20),
    'aaabaaaa', 'baaabaaa', 'shelf', 'shelves', 'co-op', 'café', 'cafe', 'a b', 'a🐈']
  for (let length = 1; length < 7; length++) {
    for (let n = 0; n < 2 ** length; n++) samples.push(n.toString(2).padStart(length, '0'))
  }
  const words = samples.map(text => prepareSpelling({ text }))
  for (const a of words) for (const b of words) {
    const exact = similarityScore(a, b)
    for (const threshold of [.4, .5, .7, .85, .95, exact]) {
      assert.equal(shapeScore(a, b, threshold), exact >= threshold ? exact : 0)
    }
  }
})

test('thresholds include exact UTF-16, transposition and prefix scores from the original ranking', () => {
  for (const [first, second, expected] of [
    ['lethal', 'leather', 0.7183673469387755],
    ['cat', 'bat', 0.6666666666666667],
    ['aaaxb', 'xaaaa', 0.4],
    ['coo-op', 'ocoo-p', 0.6666666666666667],
    ['x🐈', 'a🐈', 0.6666666666666667],
    // The shared run can raise the score even when none of the units align.
    ['abcxyz', 'xyzdef', 0.115],
    ['BA', 'ba', 0],
  ] as const) {
    const a = prepareSpelling({ text: first })
    const b = prepareSpelling({ text: second })
    assert.equal(similarityScore(a, b), expected)
    assert.equal(similarityScore(a, b, expected), expected)
    assert.equal(similarityScore(b, a, expected), expected)
    assert.equal(similarityScore(a, b, expected + Number.EPSILON), 0)
  }
})

test('legacy long spelling limits are specific to auto-grouping and exempt identical spellings and sound', () => {
  const a = prepareSpelling({ text: 'a'.repeat(257) })
  const b = prepareSpelling({ text: 'a'.repeat(256) + 'b' })
  assert.ok(similarityScore(a, b, .95) > .95)
  assert.equal(shapeScore(a, b, .5), 0)
  assert.equal(shapeScore(a, a, .95), 1)
  assert.equal(shapeScore(prepareSpelling({ text: 'sew', phonetic: '/səʊ/' }),
    prepareSpelling({ text: 'so', phonetic: 'ˈsəʊ' }), .95), 1)
})

test('curated groups retain their precise order and are not joined by a bridging word', () => {
  const words = ['adopt', 'adept', 'adapt', 'adapts', 'adapting'].map(text => ({ id: text, text }))
  const locked = [['adept', 'adopt'], ['adapts', 'adapt']]
  const groups = clusterWords(words, .5, locked)
  assert.equal(groups.length, 3)
  for (const group of locked) assert.ok(groups.some(ids => JSON.stringify(ids) === JSON.stringify(group)))
})

test('locked words keep their original indices without entering automatic comparisons', () => {
  let reads = 0
  const locked = (id: string) => ({ id, get text() { reads++; return 'same' } })
  const words = [
    locked('a'), { id: 'b', text: 'same' }, locked('c'), { id: 'd', text: 'same' },
  ]
  assert.deepEqual(clusterWords(words, .7, [['c', 'a']]), [['c', 'a'], ['b', 'd']])
  assert.equal(reads, 0)
})
