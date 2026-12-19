import assert from 'node:assert/strict'
import test from 'node:test'
import { wiktionaryChain } from '../src/platform/dictionary/wiktionary'

function fallbacks(path: string) {
  const url = new URL(path, 'https://lexicon.invalid').searchParams.get('url') ?? ''
  if (url.includes('dictionaryapi.dev')) return Response.json([{
    phonetic: '/bæŋk/', meanings: [{ partOfSpeech: 'noun', definitions: [{ definition: 'A river bank.' }] }],
  }])
  if (url.includes('mymemory.translated.net')) return Response.json({ responseData: { translatedText: '河岸' } })
  return new Response(null, { status: 404 })
}

test('cancelling a definition during body read stops the caller without disabling the host', async t => {
  const controller = new AbortController()
  let hits = 0
  t.mock.method(globalThis, 'fetch', async (path: string) => {
    if (!path.includes('/page/definition/')) return fallbacks(path)
    hits++
    if (hits > 1) return Response.json({ en: [{ partOfSpeech: 'noun', definitions: [{ definition: 'A steep slope.' }] }] })
    return { ok: true, json: async () => { controller.abort(); throw controller.signal.reason } }
  })
  await assert.rejects(wiktionaryChain('bank', controller.signal), { name: 'AbortError' })
  assert.equal((await wiktionaryChain('bank'))?.meanings[0].en, 'A steep slope.')
  assert.equal(hits, 2)
})

test('a timeout reading Wiktionary JSON retains parallel dictionary and translation results', async t => {
  let reads = 0
  t.mock.method(globalThis, 'fetch', async (path: string) => {
    if (!path.includes('/page/definition/')) return fallbacks(path)
    return { ok: true, json: async () => { reads++; throw new DOMException('slow body', 'TimeoutError') } }
  })
  assert.deepEqual(await wiktionaryChain('bank'), {
    text: 'bank', phonetic: '/bæŋk/', gloss: '河岸', meanings: [{ pos: 'n.', en: 'A river bank.', zh: '河岸' }],
  })
  assert.equal(reads, 1)
})
