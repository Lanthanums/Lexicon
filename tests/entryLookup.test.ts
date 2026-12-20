import assert from 'node:assert/strict'
import test from 'node:test'
import { createEntryLookup, ENTRY_BATCH_LIMIT } from '../src/lib/entryLookup'
import { emptyLibrary } from '../src/lib/libraryDefaults'

const definition = (text: string) => ({ text, gloss: '释义', meanings: [] })
function library() {
  const state = emptyLibrary()
  state.words.a = { ...definition('CAN’T'), id: 'a', groupId: 'g', addedAt: 0, source: 'manual' }
  state.groups.g = { id: 'g', wordIds: ['a'], manual: false, createdAt: 0 }
  return state
}

const evidence = { lookup: async () => [], verify: async () => new Set<string>() }
const report = () => {}

test('preflight keeps direct additions, a known word and malformed submissions separate', async () => {
  const state = library()
  const direct = definition(' ＢＡＮＫ ')
  assert.equal(createEntryLookup('123', state).kind, 'empty')
  assert.equal(createEntryLookup({ ...direct, text: 'one;two' }, state).kind, 'invalid')
  assert.deepEqual(createEntryLookup("can't", state), { kind: 'existing', word: state.words.a })
  const request = createEntryLookup(direct, state)
  assert.ok(request.kind === 'ready')
  const batch = await request.run({
    signal: new AbortController().signal, lookup: async () => assert.fail('unexpected lookup'), evidence, report,
  })
  assert.deepEqual(batch.items[0].input, { ...direct, text: 'bank', source: 'api' })
})

test('direct and fetched definitions apply the same gloss check without re-fetching a daily word', async () => {
  for (const gloss of ['  ', ' Bank ', '河岸', ' a river bank ']) {
    const result = { text: 'ＢＡＮＫ', gloss, meanings: [] }
    for (const source of [result, result.text]) {
      const request = createEntryLookup(source, emptyLibrary())
      assert.ok(request.kind === 'ready')
      let calls = 0
      const batch = await request.run({
        signal: new AbortController().signal, evidence, report,
        lookup: async () => { calls++; return result },
      })
      assert.equal(calls, typeof source === 'string' ? 1 : 0)
      const expected = gloss === '  ' || gloss === ' Bank ' ? undefined : { ...result, text: 'bank', source: 'api' }
      assert.deepEqual(batch.items[0].input, expected)
    }
  }
})

test('single preflight and batch duplicate checks keep the first normalized legacy spelling', async () => {
  const state = library()
  state.words.b = { ...state.words.a, text: "can't", id: 'b' }
  state.groups.g.wordIds.push('b')
  assert.deepEqual(createEntryLookup("can't", state), { kind: 'existing', word: state.words.a })
  const request = createEntryLookup('ＢＡＮＫ;ＣＡＮ’Ｔ', state)
  assert.ok(request.kind === 'ready')
  const calls: string[] = []
  await request.run({
    signal: new AbortController().signal, evidence, report,
    lookup: async text => { calls.push(text); return definition(text) },
  })
  assert.deepEqual(calls, ['bank'])
})

test('four workers keep input order across missing, duplicate, failed and out-of-order definitions', async () => {
  const state = library()
  const request = createEntryLookup("one;can't;two;one;three;four;five;six;bad123", state)
  assert.ok(request.kind === 'ready')
  const calls: string[] = [], completed: string[] = [], progress: [number, number, string, boolean][] = []
  let release!: () => void
  const first = new Promise<void>(resolve => { release = resolve })
  const result = request.run({
    signal: new AbortController().signal, evidence,
    report: (...args) => progress.push(args),
    lookup: async (text, _signal, fallback) => {
      calls.push(text)
      if (text === 'one') await first
      if (text === 'two') fallback()
      if (text === 'four') throw new Error('no connection')
      completed.push(text)
      return { ...definition(text), gloss: text === 'three' ? ' Three ' : '释义' }
    },
  })
  assert.deepEqual(calls, ['one', 'two', 'three', 'four'])
  await Promise.resolve()
  assert.deepEqual(calls.slice(4), ['five', 'six'])
  release()
  const batch = await result
  assert.equal(completed.at(-1), 'one')
  assert.deepEqual(batch.items.map(item => item.text), ['one', "can't", 'two', 'three', 'four', 'five', 'six'])
  assert.deepEqual(batch.items.map(item => item.input?.text), ['one', undefined, 'two', undefined, undefined, 'five', 'six'])
  assert.deepEqual(batch.invalid, ['bad123'])
  assert.equal(batch.repeated, 1)
  assert.deepEqual(progress.at(-1), [6, 6, 'six', true])
  assert.equal(Object.keys(state.words).length, 1)
})

test('the batch limit splits the normalized queue and preserves the tail', async () => {
  assert.equal(ENTRY_BATCH_LIMIT, 100)
  const texts = Array.from({ length: ENTRY_BATCH_LIMIT + 3 }, (_, i) => 'a'.repeat(i + 1))
  const request = createEntryLookup(texts.join('\n'), emptyLibrary())
  assert.ok(request.kind === 'ready')
  const batch = await request.run({
    signal: new AbortController().signal, lookup: async text => definition(text), evidence, report,
  })
  assert.deepEqual(batch.items.map(item => item.text), texts.slice(0, 100))
  assert.deepEqual(batch.remaining, texts.slice(100))
})

test('late results and fallback notifications after cancellation cannot start another request or prefetch', async () => {
  const request = createEntryLookup('one;two;three;four;five', library())
  assert.ok(request.kind === 'ready')
  const controller = new AbortController()
  let reports = 0, requests = 0, prefetched = 0
  const result = request.run({
    signal: controller.signal, report: () => reports++,
    evidence: { ...evidence, lookup: async () => { prefetched++; return [] } },
    lookup: async (text, _signal, fallback) => {
      requests++
      await Promise.resolve()
      fallback()
      return definition(text)
    },
  })
  controller.abort()
  await assert.rejects(result, { name: 'AbortError' })
  assert.deepEqual({ reports, requests, prefetched }, { reports: 4, requests: 4, prefetched: 0 })
})
