import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createDictionaryLookup, retryDefinition, WordLookupNetworkError, WordNotFoundError } from '../src/platform/dictionary'

const youdaoOnly = [{ id: 'youdao-web', label: 'Youdao', enabled: true }]

function youdaoEntry(headword: string, gloss: string) {
  return {
    'return-phrase': { l: { i: headword } },
    ukphone: 'njuːˈmætɪk',
    trs: [{ tr: [{ l: { i: [gloss] } }] }],
  }
}

test('parses a matching Youdao array entry and keeps its phonetic and part of speech', async t => {
  const lookupWord = createDictionaryLookup(new AbortController().signal)
  t.mock.method(globalThis, 'fetch', async () => Response.json({
    input: 'Pneumatic',
    ec: { word: [youdaoEntry('pneumatic', 'adj. 气动的；充气的')] },
    simple: { word: [{ 'return-phrase': 'pneumatic' }] },
  }))

  const result = await lookupWord('pneumatic', undefined, youdaoOnly)
  assert.equal(result.phonetic, '/njuːˈmætɪk/')
  assert.deepEqual(result.meanings, [{ pos: 'adj.', en: '', zh: '气动的；充气的' }])
})

test('uses a lemma entry when Youdao explicitly lists the queried inflection', async t => {
  const lookupWord = createDictionaryLookup(new AbortController().signal)
  t.mock.method(globalThis, 'fetch', async () => Response.json({
    input: 'runners',
    ec: { word: [{ ...youdaoEntry('runner', 'n. 跑步者'), wfs: [{ wf: { value: 'runners' } }] }] },
  }))
  assert.equal((await lookupWord('runners', undefined, youdaoOnly)).gloss, '跑步者')
})

test('rejects unrelated Youdao headwords and web-only translations, even with a correct query echo', async t => {
  const lookupWord = createDictionaryLookup(new AbortController().signal)
  const fetchMock = t.mock.method(globalThis, 'fetch', async (input: string) => {
    const request = new URL(input, 'https://lexicon.invalid')
    if (!request.pathname.startsWith('/youdao/')) return new Response(null, { status: 404 })
    const word = request.searchParams.get('q')
    const web = { 'web-translation': [{ key: 'locoism', trans: [{ value: '疯草病' }] }] }
    if (word === 'locoism') return Response.json({ input: word, web_trans: web })
    return Response.json({
      input: word,
      ec: { word: [youdaoEntry('locoism', 'n. 疯草病')] },
      web_trans: web,
    })
  })

  await assert.rejects(lookupWord('hydraulic', undefined, youdaoOnly), WordNotFoundError)
  await assert.rejects(lookupWord('locoism', undefined, youdaoOnly), WordNotFoundError)
  assert.equal(fetchMock.mock.calls.filter(({ arguments: [url] }) => typeof url === 'string' && url.startsWith('/youdao/')).length, 2)
})

test('backup keeps adjective and noun translations when the standalone translation is unavailable', async t => {
  t.mock.method(globalThis, 'fetch', async (input: string) => {
    const request = new URL(input, 'https://lexicon.invalid')
    const upstream = request.pathname === '/fwd' ? new URL(request.searchParams.get('url')!) : request
    if (upstream.hostname === 'api.dictionaryapi.dev') {
      return Response.json([{
        word: 'pneumatic',
        phonetic: '/njuːˈmætɪk/',
        meanings: [
          { partOfSpeech: 'noun', definitions: [{ definition: 'An air-filled tyre.' }, { definition: 'A vehicle with these tyres.' }] },
          { partOfSpeech: 'adjective', definitions: [{ definition: 'Operated by compressed air.' }] },
        ],
      }])
    }
    if (upstream.hostname === 'api.mymemory.translated.net') {
      const text = upstream.searchParams.get('q')
      const translatedText = text === 'An air-filled tyre.' ? '充气轮胎' :
        text === 'Operated by compressed air.' ? '用压缩空气驱动的' : ''
      return Response.json({ responseData: { translatedText } })
    }
    return new Response(null, { status: 404 })
  })
  const result = await retryDefinition('pneumatic', youdaoOnly)
  assert.equal(result.gloss, '充气轮胎；用压缩空气驱动的')
  assert.equal(result.phonetic, '/njuːˈmætɪk/')
})

test('emits one progress event before querying the backup for an incorrect Youdao entry', async t => {
  const lookupWord = createDictionaryLookup(new AbortController().signal)
  const events: string[] = []
  t.mock.method(globalThis, 'fetch', async (input: string) => {
    const request = new URL(input, 'https://lexicon.invalid')
    if (request.pathname.startsWith('/youdao/')) {
      events.push('youdao')
      return Response.json({ input: 'misdirected' })
    }
    if (request.searchParams.get('url')?.includes('backup.example')) {
      events.push('backup')
      return Response.json({ translation: '备用译文' })
    }
    return new Response(null, {status: 404})
  })
  await assert.rejects(lookupWord('fallbackfixture', undefined, [
    ...youdaoOnly,
    {id: 'custom', label: 'Backup', enabled: true, endpoint: 'https://backup.example/{word}'},
  ], () => events.push('notice')), WordNotFoundError)
  assert.deepEqual(events, ['youdao', 'notice', 'backup'])
})
test('configured custom providers receive the same encoded fields and nested gloss contract', async t => {
  const lookupWord = createDictionaryLookup(new AbortController().signal)
  const request = t.mock.method(globalThis, 'fetch', async (input: string) => {
    const forwarded = new URL(input, 'https://lexicon.invalid')
    assert.equal(forwarded.pathname, '/fwd')
    const url = new URL(forwarded.searchParams.get('url')!)
    assert.equal(url.pathname, '/lookup')
    assert.equal(url.searchParams.get('text'), 'field note')
    assert.equal(url.searchParams.get('app'), 'demo id')
    assert.equal(url.searchParams.get('token'), 'key+demo')
    return Response.json({ payload: { phrase: '现场笔记' } })
  })
  const result = await lookupWord('field note', undefined, [{
    id: 'custom-mock-provider',
    label: 'Custom',
    enabled: true,
    endpoint: 'https://dictionary.example/lookup?text={word}&app={appid}&token={key}',
    glossPath: 'payload.phrase',
    appId: 'demo id',
    apiKey: 'key+demo',
  }])
  assert.deepEqual(result, {
    text: 'field note', gloss: '现场笔记', meanings: [{ pos: '', en: '', zh: '现场笔记' }],
  })
  assert.equal(request.mock.callCount(), 1)
})

test('cancelling during a provider request preserves the abort and stops retries and fallbacks', async t => {
  const lookupWord = createDictionaryLookup(new AbortController().signal)
  const controller = new AbortController()
  const fetch = t.mock.method(globalThis, 'fetch', async () => {
    controller.abort()
    throw controller.signal.reason
  })
  const providers = [...youdaoOnly, { id: 'custom', label: 'Example', enabled: true, endpoint: 'https://example.invalid/{word}' }]
  await assert.rejects(lookupWord('cancelled-word', controller.signal, providers), { name: 'AbortError' })
  assert.equal(fetch.mock.callCount(), 1)
  await assert.rejects(retryDefinition('cancelled-word', providers, controller.signal), { name: 'AbortError' })
  assert.equal(fetch.mock.callCount(), 1)
})

test('a provider network failure retries only the primary web provider, while a miss does not retry', async t => {
  const lookupWord = createDictionaryLookup(new AbortController().signal)
  const request = t.mock.method(globalThis, 'fetch', async () => { throw new TypeError('offline') })
  await assert.rejects(lookupWord('networkfixture', undefined, youdaoOnly), WordLookupNetworkError)
  assert.equal(request.mock.callCount(), 2)
  await assert.rejects(lookupWord('otherfixture', undefined, []), WordNotFoundError)
  assert.equal(request.mock.callCount(), 2)
})

test('cached results are detached copies, scoped to the provider configuration, and valid for one day', async t => {
  const lookupWord = createDictionaryLookup(new AbortController().signal)
  const providers = [{ id: 'custom-test', label: 'Test', enabled: true, endpoint: 'https://example.invalid/{word}' }]
  const request = t.mock.method(globalThis, 'fetch', async () => Response.json({ translation: '词义' }))
  let now = 100_000_000
  t.mock.method(Date, 'now', () => now)
  const initial = await lookupWord('Cacheprobe ', undefined, providers)
  initial.meanings[0].zh = 'changed'
  now += 86_400_000 - 1
  assert.equal((await lookupWord(' cacheprobe', undefined, structuredClone(providers))).meanings[0].zh, '词义')
  assert.equal(request.mock.callCount(), 1)
  now++
  await lookupWord('cacheprobe', undefined, providers)
  assert.equal(request.mock.callCount(), 2)
  await lookupWord('cacheprobe', undefined, [{ ...providers[0], apiKey: 'synthetic' }])
  assert.equal(request.mock.callCount(), 3)
})

test('library lifetimes isolate cached words and cancel both cached and unfinished lookups', async t => {
  const providers = [{ id: 'custom-test', label: 'Test', enabled: true, endpoint: 'https://example.invalid/{word}' }]
  const first = new AbortController()
  const original = createDictionaryLookup(first.signal)
  const replacement = createDictionaryLookup(new AbortController().signal)
  let finish!: (response: Response) => void
  const request = t.mock.method(globalThis, 'fetch', async (input: string) => {
    if (input.includes('delayed')) return new Promise<Response>(resolve => { finish = resolve })
    return Response.json({ translation: first.signal.aborted ? 'new' : 'old' })
  })
  assert.equal((await original('example', undefined, providers)).gloss, 'old')
  const pending = original('delayed', undefined, providers)
  first.abort()
  finish(Response.json({ translation: 'late' }))
  await assert.rejects(pending, { name: 'AbortError' })
  await assert.rejects(original('example', undefined, providers), { name: 'AbortError' })
  assert.equal((await replacement('example', undefined, providers)).gloss, 'new')
  assert.equal(request.mock.callCount(), 3)
})

test('a delayed provider cannot fill the replacement cache and only 500 results are retained', async t => {
  const lookup = createDictionaryLookup(new AbortController().signal)
  const old = [{ id: 'custom-test', label: 'Test', enabled: true, endpoint: 'https://old.invalid/{word}' }]
  const current = [{ ...old[0], endpoint: 'https://new.invalid/{word}' }]
  let finish!: (response: Response) => void
  const request = t.mock.method(globalThis, 'fetch', async (input: string) => {
    if (input.includes('old.invalid')) return new Promise<Response>(resolve => { finish = resolve })
    return Response.json({ translation: 'current' })
  })
  const pending = lookup('first', undefined, old)
  await lookup('first', undefined, current)
  finish(Response.json({ translation: 'previous' }))
  assert.equal((await pending).gloss, 'previous')
  assert.equal((await lookup('first', undefined, current)).gloss, 'current')
  assert.equal(request.mock.callCount(), 2)
  for (let i = 1; i <= 500; i++) await lookup('sample' + i, undefined, current)
  await lookup('sample1', undefined, current)
  assert.equal(request.mock.callCount(), 502)
  await lookup('first', undefined, current)
  assert.equal(request.mock.callCount(), 503)
})
