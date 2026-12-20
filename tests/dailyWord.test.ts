import assert from 'node:assert/strict'
import test from 'node:test'
import { dailyDefinitions, selectDailyWord } from '../src/lib/dailySelection'
import { createDailyWordSource } from '../src/platform/dailyWord'
import type { Word } from '../src/types'

const today = '2026-11-28'
const todayKey = 'lexicon-daily-' + today
const yesterdayKey = 'lexicon-daily-2026-11-27'
const article = { word: 'Sample', partOfSpeech: 'noun', definition: 'An example', source: 'merriam-webster' }
const definition = { text: 'sample', gloss: '样例', meanings: [{ pos: 'n.', en: 'An example' }] }

function storage(entries: [string, string][] = []) {
  const data = new Map(entries)
  return {
    get length() { return data.size },
    key(index: number) { return [...data.keys()][index] ?? null },
    getItem(key: string) { return data.get(key) ?? null },
    setItem(key: string, value: string) { data.set(key, value) },
    removeItem(key: string) { data.delete(key) },
  }
}

test('the local daily selection is independent of insertion order and shuffles away from the shown word', () => {
  const word = (text: string): Word => ({ id: text, text, gloss: text, meanings: [], groupId: text, source: 'manual', addedAt: 0 })
  const words = { beta: word('beta'), alpha: word('alpha') }
  const selected = selectDailyWord(words, today)
  assert.ok(selected)
  assert.equal(selectDailyWord({ alpha: words.alpha, beta: words.beta }, today), selected)
  assert.notEqual(selectDailyWord(words, today, selected.text, () => 0), selected)
  assert.equal(selectDailyWord({ beta: words.beta }, today, 'beta'), words.beta)
  assert.equal(selectDailyWord({}, today), undefined)
})

test('daily lookup refreshes a damaged cache and only removes obsolete daily entries', async t => {
  const cache = storage([[todayKey, '{"wotd":{"word":10}}'], [yesterdayKey, 'old'], ['other-preference', 'keep']])
  const request = t.mock.method(globalThis, 'fetch', async () => Response.json(article))
  const dictionary = t.mock.fn(async () => definition)
  const load = createDailyWordSource(dictionary, () => cache)
  const signal = new AbortController().signal
  const first = await load(today, signal)
  assert.equal(first?.wotd.word, 'Sample')
  assert.deepEqual(first?.data, definition)
  assert.equal(cache.getItem(yesterdayKey), null)
  assert.equal(cache.getItem('other-preference'), 'keep')
  assert.deepEqual(await load(today, signal), first)
  assert.equal(request.mock.callCount(), 1)
  assert.equal(dictionary.mock.callCount(), 1)
})

test('an explicit retry can enrich a cached English article without requesting it again', async t => {
  const cache = storage([[todayKey, JSON.stringify({ wotd: article, data: null })]])
  const request = t.mock.method(globalThis, 'fetch', async () => { throw Error('The article is already cached') })
  const load = createDailyWordSource(async () => definition, () => cache)
  const signal = new AbortController().signal
  assert.equal((await load(today, signal))?.data, null)
  assert.deepEqual((await load(today, signal, true))?.data, definition)
  assert.equal(request.mock.callCount(), 0)
})

test('a mismatched definition cannot be displayed, saved or re-cached for a different article', async t => {
  const wrong = { ...definition, text: 'simple' }
  const cache = storage([[todayKey, JSON.stringify({ wotd: article, data: wrong })]])
  const request = t.mock.method(globalThis, 'fetch', async () => { throw Error('Keep the valid article') })
  const lookup = t.mock.fn(async () => wrong)
  const load = createDailyWordSource(lookup, () => cache)
  const signal = new AbortController().signal
  const first = await load(today, signal)
  assert.equal(first?.wotd.word, article.word)
  assert.equal(first?.data, null)
  assert.equal(lookup.mock.callCount(), 0)
  assert.equal((await load(today, signal, true))?.data, null)
  assert.equal(JSON.parse(cache.getItem(todayKey)!).data, null)
  assert.equal(lookup.mock.callCount(), 1)
  assert.equal(request.mock.callCount(), 0)
})

test('cached definitions for equivalent historical spellings remain usable', async () => {
  const data = { ...definition, text: "can't" }
  const cache = storage([[todayKey, JSON.stringify({ wotd: { word: ' ＣＡＮ’Ｔ ' }, data })]])
  const load = createDailyWordSource(async () => assert.fail('Already cached'), () => cache)
  assert.deepEqual((await load(today, new AbortController().signal))?.data, data)
})

test('a cancelled daily request cannot overwrite the next day’s cache', { timeout: 5000 }, async t => {
  const cache = storage([['lexicon-daily-2026-11-29', 'new day']])
  t.mock.method(globalThis, 'fetch', async () => Response.json(article))
  let finish!: (data: typeof definition) => void
  let signalStarted!: () => void
  const started = new Promise<void>(resolve => { signalStarted = resolve })
  const dictionary = t.mock.fn(() => new Promise<typeof definition>(resolve => {
    finish = resolve
    signalStarted()
  }))
  const controller = new AbortController()
  const load = createDailyWordSource(dictionary, () => cache)
  const pending = load(today, controller.signal)
  await started
  assert.equal(dictionary.mock.callCount(), 1)
  controller.abort()
  finish(definition)
  assert.equal(await pending, undefined)
  assert.equal(cache.getItem(todayKey), null)
  assert.equal(cache.getItem('lexicon-daily-2026-11-29'), 'new day')
})

test('local definitions prefer Chinese and reuse the first matching part of speech', () => {
  const local = {
    gloss: '样例，例子',
    meanings: [
      { pos: 'noun', en: 'Example', zh: '样例 例子。' },
      { pos: 'n.', en: 'Sample', zh: '样例；例子' },
      { pos: 'v.', en: 'Try', zh: '尝试' },
      { pos: 'adj.', en: 'Small' },
      { pos: 'adv.', en: '   ' },
    ],
  }
  assert.deepEqual(dailyDefinitions(local, undefined), {
    lead: local.gloss,
    pos: 'noun',
    other: [{ pos: 'v.', text: '尝试' }, { pos: 'adj.', text: 'Small' }],
  })
})

test('the English article keeps its own part of speech and can stand alone on lookup failure', () => {
  const word = { wotd: article, data: null }
  const expected = { lead: article.definition, pos: article.partOfSpeech, other: [] }
  assert.deepEqual(dailyDefinitions(undefined, word), expected)
  const extra = { pos: 'v.', en: 'Try', zh: '尝试' }
  const data = { ...definition, meanings: [...definition.meanings, extra] }
  assert.deepEqual(dailyDefinitions(undefined, { ...word, data }), {
    ...expected, other: [{ pos: extra.pos, text: extra.en }],
  })
})
