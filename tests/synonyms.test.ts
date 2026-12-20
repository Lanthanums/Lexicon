import { WORDNET, normalizeLemma, sensesFor, type SynonymShard } from '../src/lib/wordnet'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { createEntryEvidence, hasCachedSynonymEvidence, lookupSynonyms, verifySynonyms } from '../src/platform/synonyms'

const anonymous = () => ({ synonymMode: 'verified' } as const)

function shard(letter: string): SynonymShard {
  return JSON.parse(readFileSync(new URL(`../public/wordnet/${letter}.json`, import.meta.url), 'utf8'))
}

test('shipped offline shards match the pinned manifest and all references resolve', () => {
  const manifest = JSON.parse(readFileSync(new URL('../public/wordnet/manifest.json', import.meta.url), 'utf8'))
  const source = JSON.parse(readFileSync(new URL('../scripts/wordnet-source.json', import.meta.url), 'utf8'))
  assert.equal(manifest.commit, source.commit)
  assert.equal(manifest.dataset, WORDNET.dataset)
  assert.equal(manifest.edition, WORDNET.edition)
  assert.ok(manifest.source.endsWith('/' + source.commit))
  let terms = 0
  const senses = new Set<string>()
  for (const [file, metadata] of Object.entries(manifest.files) as Array<[string, { sha256: string }]>) {
    const raw = readFileSync(new URL('../public/wordnet/' + file, import.meta.url))
    assert.equal(createHash('sha256').update(raw).digest('hex'), metadata.sha256)
    const data: SynonymShard = JSON.parse(raw.toString())
    terms += Object.keys(data.lookup).length
    for (const [word, ids] of Object.entries(data.lookup)) {
      assert.equal(normalizeLemma(word), word)
      assert.equal(word[0] + '.json', file)
      for (const id of ids) {
        assert.ok(data.senses[id].terms.includes(word))
        assert.ok(data.senses[id].definition)
        assert.ok(data.senses[id].terms.length >= 2)
        senses.add(id)
      }
    }
  }
  assert.equal(terms, manifest.terms)
  assert.equal(senses.size, manifest.synsets)
})

test('real WordNet senses preserve polysemy, normalization and literal constructor entries', () => {
  assert.ok(sensesFor(' SERENE ', shard('s')).some(s => s.terms.includes('tranquil')))
  const banks = sensesFor('bank', shard('b'))
  assert.ok(banks.length > 1)
  assert.ok(banks.some(s => s.terms.includes('banking company')))
  assert.ok(banks.some(s => s.terms.includes('rely')))
  assert.ok(!banks.some(s => s.terms.includes('banking company') && s.terms.includes('rely')))
  assert.ok(sensesFor('constructor', shard('c')).some(s => s.terms.includes('builder')))
  assert.deepEqual(sensesFor('zzzz-not-a-lexicon-word', shard('z')), [])
  assert.ok(!sensesFor('hot', shard('h')).some(s => s.terms.includes('cold')))
  const fatal = sensesFor('fatal', shard('f'))
  const lethal = sensesFor('lethal', shard('l'))
  assert.ok(fatal.some(s => s.related && s.terms.includes('lethal')))
  assert.ok(lethal.some(s => s.related && s.terms.includes('fatal')))
  assert.ok(!lethal.some(s => s.terms.includes('terminal')))
  assert.ok(!fatal.some(s => s.terms.includes('leather')))
})

test('API verification uses rel_syn and only reports returned lemmas', async () => {
  let captured = ''
  const request = (async (url: string | URL | Request) => {
    captured = String(url)
    return new Response(JSON.stringify([{ word: 'Tranquil', score: 99 }, { word: 'calm' }]))
  }) as typeof fetch
  const result = await verifySynonyms('SERENE', 'sample-key', new AbortController().signal, request)
  assert.deepEqual([...result], ['tranquil', 'calm'])
  const target = new URL(new URL(captured, 'https://app.example').searchParams.get('url')!)
  assert.equal(target.hostname, 'api.datamuse.com')
  assert.equal(target.searchParams.get('rel_syn'), 'serene')
  assert.equal(target.searchParams.get('key'), 'sample-key')
  assert.ok(!result.has('unagitated'))
})

test('empty, failed, invalid and cancelled API calls never produce approval', async () => {
  const signal = new AbortController().signal
  assert.equal((await verifySynonyms('serene', '', signal, (async () => new Response('[]')) as typeof fetch)).size, 0)
  await assert.rejects(verifySynonyms('serene', '', signal, (async () => new Response('', { status: 503 })) as typeof fetch))
  await assert.rejects(verifySynonyms('serene', '', signal, (async () => new Response('{"error":"quota"}')) as typeof fetch))
  const cancelled = new AbortController(); cancelled.abort()
  await assert.rejects(verifySynonyms('serene', '', cancelled.signal, (async (_url, options) => { options?.signal?.throwIfAborted(); return new Response('[]') }) as typeof fetch))
})

test('a batch verifier shares requests per lemma and fails fast after the service fails', async () => {
  const calls: string[] = []
  const batch = new AbortController()
  const ok = createEntryEvidence(anonymous, batch.signal, (async (url: string) => {
    calls.push(new URL(new URL(url, 'https://app.example').searchParams.get('url')!).searchParams.get('rel_syn')!)
    return new Response(JSON.stringify([{ word: 'calm' }]))
  }) as typeof fetch)
  const [first, second] = await Promise.all([ok.verify('Serene'), ok.verify('serene')])
  assert.equal(first, second)
  assert.equal(first.has('calm'), true)
  assert.equal('add' in first, false)
  assert.equal('delete' in first, false)
  assert.equal('clear' in first, false)
  assert.equal(Reflect.set(first, 'has', () => true), false)
  assert.equal((await ok.verify('serene')).has('unverified'), false)
  assert.deepEqual(calls, ['serene'])

  let requests = 0
  const down = createEntryEvidence(anonymous, batch.signal, (async () => { requests++; return new Response('', { status: 503 }) }) as typeof fetch)
  await assert.rejects(down.verify('serene'), /暂时不可用/)
  await assert.rejects(down.verify('tranquil'), /暂时不可用/)
  assert.equal(requests, 1)

  const waiting = createEntryEvidence(anonymous, batch.signal, (() => new Promise(() => {})) as typeof fetch)
  const caller = new AbortController()
  const pending = waiting.verify('serene', caller.signal)
  caller.abort()
  await assert.rejects(pending)
})

test('a late failure for a retired key cannot disable a fresh verifier or start a request while offline', async () => {
  let settings: { synonymMode: 'verified' | 'offline'; synonymApiKey?: string } = {
    synonymMode: 'verified', synonymApiKey: 'first',
  }
  let calls = 0
  let release!: (response: Response) => void
  const batch = new AbortController()
  const evidence = createEntryEvidence(() => settings, batch.signal, async () => {
    calls++
    if (calls === 1) return new Promise<Response>(resolve => { release = resolve })
    return Response.json([{ word: 'calm' }])
  })
  const old = evidence.verify('still')
  settings = { synonymMode: 'verified' }
  const anonymousResult = await evidence.verify('still')
  release(new Response('', { status: 403 }))
  await assert.rejects(old)
  assert.equal(await evidence.verify('still'), anonymousResult)
  assert.equal((await evidence.verify('quiet')).has('calm'), true)
  settings = { synonymMode: 'offline' }
  await assert.rejects(evidence.verify('still'), { name: 'AbortError' })
  await assert.rejects(evidence.verify('silent'), { name: 'AbortError' })
  assert.equal(calls, 3)
})

test('a removed verification key invalidates an outstanding successful response', async () => {
  let key = 'first'
  let release!: (response: Response) => void
  const evidence = createEntryEvidence(() => ({ synonymMode: 'verified', synonymApiKey: key }),
    new AbortController().signal, () => new Promise<Response>(resolve => { release = resolve }))
  const old = evidence.verify('still')
  key = ''
  release(Response.json([{ word: 'calm' }]))
  await assert.rejects(old, { name: 'AbortError' })
})

test('cancelled verification callers cannot start work or consume a completed batch result', async () => {
  const batch = new AbortController()
  const calls: string[] = []
  const evidence = createEntryEvidence(anonymous, batch.signal, (async (input: string) => {
    calls.push(input)
    return Response.json([{ word: 'calm' }])
  }) as typeof fetch)
  await assert.rejects(evidence.verify('still', AbortSignal.abort()), { name: 'AbortError' })
  assert.equal(calls.length, 0)
  const result = await evidence.verify('serene')
  assert.equal(result.has('calm'), true)
  batch.abort()
  await assert.rejects(evidence.verify('serene'), { name: 'AbortError' })
  await assert.rejects(evidence.verify('quiet'), { name: 'AbortError' })
  assert.equal(calls.length, 1)
})

test('only batch cancellation stops shared verification for the remaining callers', async () => {
  for (const cancelBatch of [false, true]) {
    const batch = new AbortController()
    const caller = new AbortController()
    let reply!: (response: Response) => void
    let transport: AbortSignal | null | undefined
    let calls = 0
    const evidence = createEntryEvidence(anonymous, batch.signal, (_url, init) => {
      transport = init?.signal
      calls++
      return new Promise<Response>(resolve => { reply = resolve })
    })
    const leaving = evidence.verify('still', caller.signal)
    const staying = evidence.verify('STILL')
    caller.abort()
    await assert.rejects(leaving, { name: 'AbortError' })
    assert.equal(transport?.aborted, false)
    if (cancelBatch) batch.abort()
    assert.equal(transport?.aborted, cancelBatch)
    // A service may still return a valid response after cancellation.
    reply(Response.json([{ word: 'quiet' }]))
    if (cancelBatch) await assert.rejects(staying, { name: 'AbortError' })
    else assert.equal((await staying).has('quiet'), true)
    assert.equal(calls, 1)
  }
})

test('offline evidence shares pending shards and drag checks only consult completed data', async t => {
  const sense = { id: 's', pos: 'a', definition: 'quiet', terms: ['still', 'silent'] }
  const linked = { ...sense, id: 'l', related: true, terms: ['still', 'serene'] }
  let respond!: (value: Response) => void
  const request = t.mock.method(globalThis, 'fetch', () => new Promise<Response>(resolve => { respond = resolve }))
  assert.deepEqual(await lookupSynonyms(''), [])
  assert.equal(hasCachedSynonymEvidence(['still', 'silent']), false)
  assert.equal(request.mock.callCount(), 0)
  const first = lookupSynonyms(' STILL ')
  const second = lookupSynonyms('silent')
  assert.equal(hasCachedSynonymEvidence(['still', 'silent']), false)
  assert.equal(request.mock.callCount(), 1)
  respond(Response.json({ lookup: { still: ['s', 'l'], silent: ['s'], serene: ['l'] }, senses: { s: sense, l: linked } }))
  const visible = await first
  assert.deepEqual(visible, [sense, linked])
  // The page cache serves future batches and drag suggestions, including queries for other lemmas.
  assert.equal(Reflect.set(visible[0], 'definition', 'changed'), false)
  assert.equal(Reflect.set(visible[0].terms, 1, 'changed'), false)
  assert.equal(Reflect.set(visible[1], 'related', false), false)
  assert.deepEqual(await second, [sense])
  assert.equal(hasCachedSynonymEvidence(['still', 'SILENT']), true)
  assert.equal(hasCachedSynonymEvidence(['still', 'serene']), false)
  assert.equal(hasCachedSynonymEvidence(Array(9).fill('still')), false)
  assert.deepEqual(await lookupSynonyms('silent'), [sense])
  assert.equal(request.mock.callCount(), 1)
})

test('a failed shard is evicted so the next lookup can recover', async t => {
  const request = t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 500 }))
  await assert.rejects(lookupSynonyms('zonk'), /离线词库/)
  request.mock.mockImplementation(async () => Response.json({ lookup: null }))
  await assert.rejects(lookupSynonyms('zonk'), /离线词库/)
  request.mock.mockImplementation(async () => Response.json({ lookup: {}, senses: {} }))
  assert.deepEqual(await lookupSynonyms('zonk'), [])
  assert.equal(request.mock.callCount(), 3)
})

test('cancelling one batch releases just its waiter on a shared offline shard', { timeout: 2000 }, async t => {
  const first = new AbortController(), second = new AbortController()
  const cancelled = createEntryEvidence(anonymous, first.signal)
  const active = createEntryEvidence(anonymous, second.signal)
  let reply!: (response: Response) => void
  let requestSignal: AbortSignal | undefined
  const request = t.mock.method(globalThis, 'fetch', (_path: string, init?: RequestInit) => {
    requestSignal = init?.signal ?? undefined
    return new Promise<Response>(resolve => { reply = resolve })
  })
  const firstResult = cancelled.lookup('quiet')
  const secondResult = active.lookup('quiet')
  first.abort()
  await assert.rejects(firstResult, { name: 'AbortError' })
  await assert.rejects(cancelled.lookup('another'), { name: 'AbortError' })
  assert.equal(requestSignal?.aborted, false)
  const sense = { id: 'q', pos: 'a', definition: 'quiet', terms: ['quiet', 'still'] }
  reply(Response.json({ lookup: { quiet: ['q'] }, senses: { q: sense } }))
  assert.deepEqual(await secondResult, [sense])
  assert.equal(request.mock.callCount(), 1)
})

test('a local shard deadline evicts the failed request and allows another load', { timeout: 2000 }, async t => {
  const deadline = new AbortController()
  const timer = t.mock.method(AbortSignal, 'timeout', () => deadline.signal)
  const request = t.mock.method(globalThis, 'fetch', (_path: string, init?: RequestInit) =>
    new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(init.signal?.reason))
    }))
  const pending = lookupSynonyms('yellow')
  deadline.abort(new DOMException('offline deadline', 'TimeoutError'))
  await assert.rejects(pending, { name: 'TimeoutError' })
  timer.mock.restore()
  request.mock.mockImplementation(async () => Response.json({ lookup: {}, senses: {} }))
  assert.deepEqual(await lookupSynonyms('yellow'), [])
  assert.equal(request.mock.callCount(), 2)
})
