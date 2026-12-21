import assert from 'node:assert/strict'
import test from 'node:test'
import { createDictionary } from '../src/platform/dictionary'

function dictionary() {
  return createDictionary(new AbortController().signal, [{ id: 'wiktionary', label: 'Wiktionary', enabled: true }])
}

function fallbacks(path: string) {
  const url = new URL(path, 'https://lexicon.invalid').searchParams.get('url') ?? ''
  if (url.includes('dictionaryapi.dev')) return Response.json([{
    phonetic: '/bæŋk/', meanings: [{ partOfSpeech: 'noun', definitions: [{ definition: 'A river bank.' }] }],
  }])
  if (url.includes('mymemory.translated.net')) return Response.json({ responseData: { translatedText: '河岸' } })
  return new Response(null, { status: 404 })
}

test('cancelling a definition during body read stops the caller without disabling the host', async t => {
  const { lookupWord } = dictionary()
  const controller = new AbortController()
  let hits = 0
  t.mock.method(globalThis, 'fetch', async (path: string) => {
    if (!path.includes('/page/definition/')) return fallbacks(path)
    hits++
    if (hits > 1) return Response.json({ en: [{ partOfSpeech: 'noun', definitions: [{ definition: 'A steep slope.' }] }] })
    return { ok: true, json: async () => { controller.abort(); throw controller.signal.reason } }
  })
  await assert.rejects(lookupWord('bank', controller.signal), { name: 'AbortError' })
  assert.equal((await lookupWord('bank'))?.meanings[0].en, 'A steep slope.')
  assert.equal(hits, 2)
})

test('a timeout reading Wiktionary JSON retains parallel dictionary and translation results', async t => {
  const { lookupWord } = dictionary()
  let reads = 0
  t.mock.method(globalThis, 'fetch', async (path: string) => {
    if (!path.includes('/page/definition/')) return fallbacks(path)
    return { ok: true, json: async () => { reads++; throw new DOMException('slow body', 'TimeoutError') } }
  })
  assert.deepEqual(await lookupWord('bank'), {
    text: 'bank', phonetic: '/bæŋk/', gloss: '河岸', meanings: [{ pos: 'n.', en: 'A river bank.', zh: '河岸' }],
  })
  assert.equal(reads, 1)
})

test('a hard outage skips both Wiktionary routes for this dictionary only, including manual retries', async t => {
  const routes: string[] = []
  t.mock.method(globalThis, 'fetch', async (path: string) => {
    if (!path.startsWith('https://en.wiktionary.org/')) return fallbacks(path)
    if (!path.includes('/page/definition/')) {
      routes.push('ipa')
      return new Response(null, { status: 404 })
    }
    routes.push('definition')
    if (routes.length === 1) throw new TypeError('offline')
    return Response.json({ en: [{ partOfSpeech: 'noun', definitions: [{ definition: 'Source restored.' }] }] })
  })
  const first = dictionary()
  assert.equal((await first.lookupWord('bank')).meanings[0].en, 'A river bank.')
  assert.equal((await first.retryDefinition('river')).meanings[0].en, 'A river bank.')
  assert.deepEqual(routes, ['definition', 'ipa'])
  const next = dictionary()
  assert.equal((await next.lookupWord('river')).meanings[0].en, 'Source restored.')
  assert.deepEqual(routes, ['definition', 'ipa', 'definition', 'ipa'])
  await first.lookupWord('slope')
  assert.equal(routes.length, 4)
})

test('an error response arriving after cancellation cannot disable Wiktionary for the next word', async t => {
  const { lookupWord } = dictionary()
  const controller = new AbortController()
  t.mock.method(globalThis, 'fetch', async (path: string) => {
    if (!path.includes('/page/definition/')) return fallbacks(path)
    if (path.endsWith('/bank')) {
      controller.abort()
      return new Response(null, { status: 503 })
    }
    return Response.json({ en: [{ partOfSpeech: 'noun', definitions: [{ definition: 'A steep slope.' }] }] })
  })
  await assert.rejects(lookupWord('bank', controller.signal), { name: 'AbortError' })
  assert.equal((await lookupWord('slope')).meanings[0].en, 'A steep slope.')
})

test('both English sources preserve unknown parts of speech through lookup, cache and manual retry', async t => {
  const groups = [
    { partOfSpeech: 'Constructor', definitions: [{ definition: '<i>One</i>' }, { definition: ' ' }, { definition: 'skip' }] },
    { partOfSpeech: '__proto__', definitions: [{ definition: 'Two' }] },
    { partOfSpeech: '  Adverb ', definitions: [{ definition: 'Three' }, { definition: 'Four' }] },
    { partOfSpeech: 'noun', definitions: [{ definition: 'Five' }] },
  ]
  let fromWiki = false
  t.mock.method(globalThis, 'fetch', async (path: string) => {
    if (path.includes('/page/definition/')) return Response.json({ en: fromWiki ? groups : [] })
    if (path.includes('dictionaryapi.dev')) return Response.json(fromWiki ? [] : [{ meanings: groups }])
    return fallbacks(path)
  })
  const expected = [
    { pos: 'Constructor', en: 'One', zh: '河岸' },
    { pos: '__proto__', en: 'Two', zh: '河岸' },
    { pos: 'adv.', en: 'Three', zh: '河岸' },
    { pos: 'adv.', en: 'Four' },
  ]
  for (fromWiki of [true, false]) {
    const { lookupWord, retryDefinition } = dictionary()
    for (const lookup of [lookupWord, lookupWord, retryDefinition]) {
      assert.deepEqual((await lookup('bank')).meanings, expected)
    }
  }
})

test('Wiktionary stops once full while malformed Dictionary API groups still invalidate their phonetic', async t => {
  const groups = [
    { partOfSpeech: 'noun', definitions: [{ definition: 'A' }, { definition: 'B' }] },
    { partOfSpeech: 'verb', definitions: [{ definition: 'C' }, { definition: 'D' }] },
    { partOfSpeech: 'verb', definitions: false },
  ]
  t.mock.method(globalThis, 'fetch', async (path: string) => {
    if (path.includes('/page/definition/')) return Response.json({ en: groups })
    if (path.includes('dictionaryapi.dev')) return Response.json([{ phonetic: '/bad/', meanings: groups }])
    return fallbacks(path)
  })
  const result = await dictionary().lookupWord('bank')
  assert.deepEqual(result.meanings.map(meaning => meaning.en), ['A', 'B', 'C', 'D'])
  assert.equal(result.phonetic, undefined)
})
