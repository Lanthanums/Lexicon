import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isUsableBackup, needsDefinitionRetry } from '../src/lib/definitionQuality'
import { createDictionary, WordLookupNetworkError, WordNotFoundError } from '../src/platform/dictionary'
import { UnverifiedYoudaoEntry, youdaoLookup } from '../src/platform/dictionary/youdao'
import type { DictProviderConfig, Word } from '../src/types'

function dictionary(providers: DictProviderConfig[]) {
  return createDictionary(new AbortController().signal, providers)
}

const youdaoOnly = [{ id: 'youdao-web', label: 'Youdao', enabled: true }]

function youdaoEntry(headword: string, gloss: string) {
  return {
    'return-phrase': { l: { i: headword } },
    ukphone: 'njuːˈmætɪk',
    trs: [{ tr: [{ l: { i: [gloss] } }] }],
  }
}

test('retry is for suspect provider entries and leaves manual or supported definitions alone', () => {
  const base: Word = {
    id: 'bank', text: 'bank', addedAt: 1, groupId: 'g', source: 'api', gloss: '银行', meanings: [],
  }
  const typed = [{ pos: 'n.', en: '' }]
  assert.equal(needsDefinitionRetry(base), true)
  assert.equal(isUsableBackup(base), false)
  assert.equal(isUsableBackup({ ...base, phonetic: '/bæŋk/' }), true)
  assert.equal(isUsableBackup({ ...base, gloss: 'river edge', phonetic: '/bæŋk/' }), false)
  assert.equal(needsDefinitionRetry({ ...base, source: 'manual' }), false)
  assert.equal(needsDefinitionRetry({ ...base, phonetic: '  ', meanings: typed }), true)
  assert.equal(needsDefinitionRetry({ ...base, phonetic: '/bæŋk/' }), false)
  assert.equal(needsDefinitionRetry({ ...base, meanings: [{ pos: '', en: ' A river edge ' }] }), false)
  assert.equal(needsDefinitionRetry({ ...base, gloss: '银行；岸', meanings: [{ pos: ' ', en: '' }] }), true)
  assert.equal(needsDefinitionRetry({ ...base, gloss: '银行；岸', meanings: typed }), false)
})

test('a primary custom gloss can be cached but cannot replace a suspected definition on its own', async t => {
  const requests: string[] = []
  t.mock.method(globalThis, 'fetch', async (input: string) => {
    const request = new URL(input, 'https://lexicon.invalid')
    if (request.searchParams.get('url')?.includes('custom.example')) {
      requests.push(request.searchParams.get('url')!)
      return Response.json({ translation: '银行' })
    }
    return new Response(null, { status: 404 })
  })
  const { lookupWord, retryDefinition } = dictionary([
    { id: 'custom', label: 'Custom', enabled: true, endpoint: 'https://custom.example/{word}' },
  ])
  assert.equal((await lookupWord(' Bank ')).gloss, '银行')
  await assert.rejects(retryDefinition('BaNk'), WordNotFoundError)
  assert.equal((await lookupWord('bank')).gloss, '银行')
  assert.deepEqual(requests, ['https://custom.example/bank', 'https://custom.example/bank'])
})

test('parses a matching Youdao array entry and keeps its phonetic and part of speech', async t => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({
    input: 'Pneumatic',
    ec: { word: [youdaoEntry('pneumatic', 'adj. 气动的；充气的')] },
    simple: { word: [{ 'return-phrase': 'pneumatic' }] },
  }))

  const result = await dictionary(youdaoOnly).lookupWord('pneumatic')
  assert.equal(result.phonetic, '/njuːˈmætɪk/')
  assert.deepEqual(result.meanings, [{ pos: 'adj.', en: '', zh: '气动的；充气的' }])
})

test('Youdao distinguishes a missing definition from an unverified response before falling back', async t => {
  const anonymous = { trs: [{ tran: '河岸', pos: 'n.' }] }
  const ec = { word: anonymous }
  const bank = { word: { 'return-phrase': 'Bank' } }
  const other = { word: { 'return-phrase': 'bark' } }
  const web = { 'web-translation': [{}] }
  let body: object
  t.mock.method(globalThis, 'fetch', async () => Response.json(body))
  for (body of [{ ec, input: 'bank' }, { ec, simple: bank }, { ec, simple: bank, web_trans: web }]) {
    assert.equal((await youdaoLookup('bank'))?.gloss, '河岸')
  }
  for (body of [{}, { simple: bank }, { ec: bank }, { ec: { word: youdaoEntry('bank', '姓氏') } }]) {
    assert.equal(await youdaoLookup('bank'), null)
  }
  for (body of [
    { ec }, { simple: other }, { ec, input: 'bank', simple: other }, { ec: bank, web_trans: web },
    { ec: { word: youdaoEntry('bank', '银行') }, input: 'bank', meta: { input: 'bark' } },
  ]) {
    await assert.rejects(youdaoLookup('bank'), UnverifiedYoudaoEntry)
  }
})

test('uses a lemma entry when Youdao explicitly lists the queried inflection', async t => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({
    input: 'runners',
    ec: { word: [{ ...youdaoEntry('runner', 'n. 跑步者'), wfs: [{ wf: { value: 'runners' } }] }] },
  }))
  assert.equal((await dictionary(youdaoOnly).lookupWord('runners')).gloss, '跑步者')
})

test('rejects unrelated Youdao headwords and web-only translations, even with a correct query echo', async t => {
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

  const { lookupWord } = dictionary(youdaoOnly)
  await assert.rejects(lookupWord('hydraulic'), WordNotFoundError)
  await assert.rejects(lookupWord('locoism'), WordNotFoundError)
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
  const result = await dictionary(youdaoOnly).retryDefinition('pneumatic')
  assert.equal(result.gloss, '充气轮胎；用压缩空气驱动的')
  assert.equal(result.phonetic, '/njuːˈmætɪk/')
})

test('emits one progress event before querying the backup for an incorrect Youdao entry', async t => {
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
  const { lookupWord } = dictionary([
    ...youdaoOnly,
    {id: 'custom', label: 'Backup', enabled: true, endpoint: 'https://backup.example/{word}'},
  ])
  await assert.rejects(lookupWord('fallbackfixture', undefined, () => events.push('notice')), WordNotFoundError)
  assert.deepEqual(events, ['youdao', 'notice', 'backup'])
})
const baidu = { id: 'baidu', label: 'Baidu', appId: '10001', apiKey: 'fixture-only', enabled: true }
const cloud = { ...baidu, id: 'youdao-cloud', label: 'Youdao Cloud', appId: 'abc+xyz' }

test('configured translators forward signed requests and preserve the response fields', async t => {
  const salt = '00000000-0000-4000-8000-000000000012'
  t.mock.method(Date, 'now', () => 1_700_000_000_123)
  t.mock.method(crypto, 'randomUUID', () => salt)
  const requests: URL[] = []
  t.mock.method(globalThis, 'fetch', async (input: string) => {
    const forwarded = new URL(input, 'https://lexicon.invalid')
    assert.equal(forwarded.pathname, '/fwd')
    const url = new URL(forwarded.searchParams.get('url')!)
    requests.push(url)
    if (url.hostname === 'fanyi-api.baidu.com') {
      return Response.json({ trans_result: [{ src: 'field note', dst: ' 现场笔记 ' }, { dst: 'ignored' }] })
    }
    return Response.json({
      errorCode: '0', translation: [' 极为详尽 '],
      basic: { phonetic: 'ipa', explains: ['adj. 详细的', '详尽', 'v. 展开', 'abbr. 缩写', 'ignored'] },
    })
  })
  assert.deepEqual(await dictionary([baidu]).lookupWord(' Field Note '), {
    text: 'field note', gloss: '现场笔记', meanings: [{ pos: '', en: '', zh: '现场笔记' }],
  })
  const phrase = 'extraordinarily elaborate'
  const entry = await dictionary([cloud]).lookupWord(phrase)
  assert.deepEqual(entry, {
    text: phrase, gloss: '极为详尽', phonetic: '/ipa/',
    meanings: [
      { pos: 'adj.', en: '', zh: '详细的' }, { pos: '', en: '', zh: '详尽' },
      { pos: 'v.', en: '', zh: '展开' }, { pos: 'abbr.', en: '', zh: '缩写' },
    ],
  })
  // Fixed synthetic credentials and time make the wire contract independent of the adapters.
  assert.deepEqual(requests.map(url => [url.origin + url.pathname, Object.fromEntries(url.searchParams)]), [
    ['https://fanyi-api.baidu.com/api/trans/vip/translate', {
      q: 'field note', from: 'en', to: 'zh', appid: '10001', salt: '1700000000123',
      sign: '922d8bf112c9fbb777df0a988c4a483f',
    }],
    ['https://openapi.youdao.com/api', {
      q: phrase, from: 'en', to: 'zh-CHS', appKey: 'abc+xyz', salt,
      sign: '48f1b8273a94c8958a49dda24ee3c1dbdedc2389082994704d41f7c7e9687178',
      signType: 'v3', curtime: '1700000000',
    }],
  ])
})

test('missing credentials never send a request and blank translations advance to the next service', async t => {
  const calls = t.mock.method(globalThis, 'fetch', async (input: string) => {
    const url = new URL(input, 'https://lexicon.invalid').searchParams.get('url')!
    if (url.startsWith('https://openapi.youdao.com/')) return Response.json({ errorCode: '0', translation: [' '] })
    if (url.startsWith('https://fanyi-api.baidu.com/')) return Response.json({ trans_result: [{ dst: ' ' }] })
    return new Response(' 现场笔记 ')
  })
  const custom = { id: 'custom-test', label: 'Test', enabled: true, endpoint: 'https://example.invalid/{word}' }
  const { lookupWord } = dictionary([{ ...cloud, appId: '' }, { ...baidu, apiKey: '' }, baidu, cloud, custom])
  assert.deepEqual(await lookupWord('field note'), {
    text: 'field note', gloss: '现场笔记', meanings: [{ pos: '', en: '', zh: '现场笔记' }],
  })
  assert.equal(calls.mock.callCount(), 3)
})

test('a translation without separate senses still has a single untyped meaning', async t => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({ errorCode: '0', translation: [' 笔记 '] }))
  const result = await dictionary([cloud]).lookupWord('note')
  assert.equal(result.gloss, '笔记')
  assert.deepEqual(result.meanings, [{ pos: '', en: '', zh: '笔记' }])
})

test('configured translators cannot cache an indexed object or the first character of a string', async t => {
  const fallback = { id: 'custom-test', label: 'Backup', enabled: true, endpoint: 'https://example.invalid/{word}' }
  const samples = [
    { provider: baidu, response: { trans_result: { 0: { dst: '错误' } } } },
    { provider: cloud, response: { errorCode: '0', translation: '词汇' } },
    { provider: cloud, response: { errorCode: '0', translation: { 0: '错误' } } },
  ]
  let reply: unknown
  const request = t.mock.method(globalThis, 'fetch', async (input: string) =>
    input.includes('example.invalid') ? new Response('备用词义') : Response.json(reply))
  for (const { provider, response } of samples) {
    reply = response
    const { lookupWord } = dictionary([provider, fallback])
    assert.equal((await lookupWord('vocabulary')).gloss, '备用词义')
    assert.equal((await lookupWord('vocabulary')).gloss, '备用词义')
  }
  assert.equal(request.mock.callCount(), samples.length * 2)
})

test('invalid optional phonetics cannot replace valid text or supply dictionary evidence', async t => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({
    errorCode: '0', translation: ['词汇'], basic: { phonetic: { ipa: 'broken' }, explains: ['n. 词汇'] },
  }))
  const result = await dictionary([cloud]).lookupWord('vocabulary')
  assert.equal(result.phonetic, undefined)
  assert.equal(result.gloss, '词汇')
  assert.equal(isUsableBackup(result), false)
  assert.deepEqual(result.meanings, [{ pos: 'n.', en: '', zh: '词汇' }])
})

test('unreadable translation payloads remain distinct from a provider miss', async t => {
  let reply: unknown
  t.mock.method(globalThis, 'fetch', async () => Response.json(reply))
  for (const provider of [baidu, cloud]) {
    const { lookupWord } = dictionary([provider])
    reply = null
    await assert.rejects(lookupWord('note'), WordLookupNetworkError)
    reply = {}
    await assert.rejects(lookupWord('note'), WordNotFoundError)
    reply = provider === cloud
      ? { errorCode: '0', translation: ['词汇'], basic: { explains: [false] } }
      : { trans_result: [{ dst: {} }] }
    await assert.rejects(lookupWord('note'), WordLookupNetworkError)
  }
})

test('custom providers fall back to the first translation when the configured string is blank', async t => {
  const provider = {
    id: 'custom-test', label: 'Test', enabled: true,
    endpoint: 'https://example.invalid/{word}', glossPath: 'data.phrase',
  }
  t.mock.method(globalThis, 'fetch', async () => Response.json({
    data: { phrase: '  ' }, translation: [' 笔记 ', 'ignored'], dst: 'ignored',
  }))
  const result = await dictionary([provider]).lookupWord('note')
  assert.deepEqual(result, { text: 'note', gloss: '笔记', meanings: [{ pos: '', en: '', zh: '笔记' }] })
})

test('configured custom providers receive the same encoded fields and nested gloss contract', async t => {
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
  const { lookupWord } = dictionary([{
    id: 'custom-mock-provider',
    label: 'Custom',
    enabled: true,
    endpoint: 'https://dictionary.example/lookup?text={word}&app={appid}&token={key}',
    glossPath: 'payload.phrase',
    appId: 'demo id',
    apiKey: 'key+demo',
  }])
  const result = await lookupWord('field note')
  assert.deepEqual(result, {
    text: 'field note', gloss: '现场笔记', meanings: [{ pos: '', en: '', zh: '现场笔记' }],
  })
  assert.equal(request.mock.callCount(), 1)
})

test('cancelling during a provider request preserves the abort and stops retries and fallbacks', async t => {
  const controller = new AbortController()
  const fetch = t.mock.method(globalThis, 'fetch', async () => {
    controller.abort()
    throw controller.signal.reason
  })
  const providers = [...youdaoOnly, { id: 'custom', label: 'Example', enabled: true, endpoint: 'https://example.invalid/{word}' }]
  const { lookupWord, retryDefinition } = dictionary(providers)
  await assert.rejects(lookupWord('cancelled-word', controller.signal), { name: 'AbortError' })
  assert.equal(fetch.mock.callCount(), 1)
  await assert.rejects(retryDefinition('cancelled-word', controller.signal), { name: 'AbortError' })
  assert.equal(fetch.mock.callCount(), 1)
})

test('both lookup paths reject blank inputs after checking cancellation and before calling a provider', async t => {
  const request = t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 404 }))
  const { lookupWord, retryDefinition } = dictionary(youdaoOnly)
  for (const lookup of [lookupWord, retryDefinition]) {
    await assert.rejects(lookup('  '), new WordNotFoundError('  '))
    await assert.rejects(lookup('  ', AbortSignal.abort()), { name: 'AbortError' })
  }
  assert.equal(request.mock.callCount(), 0)
})

test('a provider network failure retries only the primary web provider, while a miss does not retry', async t => {
  const request = t.mock.method(globalThis, 'fetch', async () => { throw new TypeError('offline') })
  await assert.rejects(dictionary(youdaoOnly).lookupWord('networkfixture'), WordLookupNetworkError)
  assert.equal(request.mock.callCount(), 2)
  await assert.rejects(dictionary([]).lookupWord('otherfixture'), WordNotFoundError)
  assert.equal(request.mock.callCount(), 2)
})

test('cached results are detached copies, scoped to the provider configuration, and valid for one day', async t => {
  const providers = [{ id: 'custom-test', label: 'Test', enabled: true, endpoint: 'https://example.invalid/{word}' }]
  const request = t.mock.method(globalThis, 'fetch', async () => Response.json({ translation: '词义' }))
  let now = 100_000_000
  t.mock.method(Date, 'now', () => now)
  const { lookupWord } = dictionary(providers)
  const initial = await lookupWord('Cacheprobe ')
  initial.meanings[0].zh = 'changed'
  now += 86_400_000 - 1
  assert.equal((await lookupWord(' cacheprobe')).meanings[0].zh, '词义')
  assert.equal(request.mock.callCount(), 1)
  now++
  await lookupWord('cacheprobe')
  assert.equal(request.mock.callCount(), 2)
  await dictionary([{ ...providers[0], apiKey: 'synthetic' }]).lookupWord('cacheprobe')
  assert.equal(request.mock.callCount(), 3)
})

test('a dictionary keeps its configured routes for new queries, retries and cached words', async t => {
  const providers = [{ id: 'custom-test', label: 'Test', enabled: true, endpoint: 'https://first.invalid/{word}' }]
  const urls: string[] = []
  t.mock.method(globalThis, 'fetch', async (input: string) => {
    const url = new URL(input, 'https://lexicon.invalid').searchParams.get('url')
    if (!url?.includes('.invalid/')) return new Response(null, { status: 404 })
    urls.push(url)
    return Response.json({ translation: url.includes('first.invalid') ? '原词义' : '新词义' })
  })
  const session = dictionary(providers)
  assert.equal((await session.lookupWord('cached')).gloss, '原词义')
  providers[0].endpoint = 'https://second.invalid/{word}'
  providers.unshift({ ...providers[0], id: 'custom-added' })
  assert.equal((await session.lookupWord('cached')).gloss, '原词义')
  assert.equal((await session.lookupWord('fresh')).gloss, '原词义')
  await assert.rejects(session.retryDefinition('retry'), WordNotFoundError)
  assert.deepEqual(urls, ['cached', 'fresh', 'retry'].map(word => `https://first.invalid/${word}`))
  assert.equal((await dictionary(providers).lookupWord('cached')).gloss, '新词义')
})

test('library lifetimes isolate cached words and cancel both cached and unfinished lookups', async t => {
  const providers = [{ id: 'custom-test', label: 'Test', enabled: true, endpoint: 'https://example.invalid/{word}' }]
  const first = new AbortController()
  const original = createDictionary(first.signal, providers)
  const replacement = dictionary(providers)
  let finish!: (response: Response) => void
  const request = t.mock.method(globalThis, 'fetch', async (input: string) => {
    if (input.includes('delayed')) return new Promise<Response>(resolve => { finish = resolve })
    return Response.json({ translation: first.signal.aborted ? 'new' : 'old' })
  })
  assert.equal((await original.lookupWord('example')).gloss, 'old')
  const pending = original.lookupWord('delayed')
  first.abort()
  finish(Response.json({ translation: 'late' }))
  await assert.rejects(pending, { name: 'AbortError' })
  await assert.rejects(original.lookupWord('example'), { name: 'AbortError' })
  await assert.rejects(original.retryDefinition('example'), { name: 'AbortError' })
  assert.equal((await replacement.lookupWord('example')).gloss, 'new')
  assert.equal(request.mock.callCount(), 3)
})

test('a delayed provider cannot fill the replacement cache and only 500 results are retained', async t => {
  const old = [{ id: 'custom-test', label: 'Test', enabled: true, endpoint: 'https://old.invalid/{word}' }]
  const current = [{ ...old[0], endpoint: 'https://new.invalid/{word}' }]
  let finish!: (response: Response) => void
  const request = t.mock.method(globalThis, 'fetch', async (input: string) => {
    if (input.includes('old.invalid')) return new Promise<Response>(resolve => { finish = resolve })
    return Response.json({ translation: 'current' })
  })
  const { lookupWord } = dictionary(current)
  const pending = dictionary(old).lookupWord('first')
  await lookupWord('first')
  finish(Response.json({ translation: 'previous' }))
  assert.equal((await pending).gloss, 'previous')
  assert.equal((await lookupWord('first')).gloss, 'current')
  assert.equal(request.mock.callCount(), 2)
  for (let i = 1; i <= 500; i++) await lookupWord('sample' + i)
  await lookupWord('sample1')
  assert.equal(request.mock.callCount(), 502)
  await lookupWord('first')
  assert.equal(request.mock.callCount(), 503)
})

test('an omitted chain uses the built-in fallback while an explicitly empty one issues no requests', async t => {
  const request = t.mock.method(globalThis, 'fetch', async (input: string) => {
    const route = new URL(input, 'https://lexicon.invalid')
    const url = route.pathname === '/fwd' ? new URL(route.searchParams.get('url')!) : route
    if (url.hostname === 'api.dictionaryapi.dev') {
      return Response.json([{
        word: 'plain', meanings: [{ partOfSpeech: 'adjective', definitions: [{ definition: 'simple' }] }],
      }])
    }
    if (url.hostname === 'api.mymemory.translated.net') {
      return Response.json({ responseData: { translatedText: '朴素' } })
    }
    return new Response(null, { status: 404 })
  })
  await assert.rejects(dictionary([]).lookupWord('plain'), WordNotFoundError)
  assert.equal(request.mock.callCount(), 0)
  const fallback = createDictionary(new AbortController().signal)
  assert.equal((await fallback.lookupWord('plain')).gloss, '朴素')
  assert.equal(request.mock.calls.filter(({ arguments: [url] }) => typeof url === 'string' && url.startsWith('/youdao/')).length, 2)
})
