import { SYNONYM_MODES } from '../src/types/index'
import { SHAPE_THRESHOLD } from '../src/lib/similarity'
import { emptyLibrary } from '../src/lib/libraryDefaults'
import { createGuideLibrary } from '../src/sections/tutorial'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { decodeLibrary, libraryDocument, normalizeState } from '../src/lib/state'
const legacy = { words: { a: { id: 'a', text: 'accept', gloss: '接受', meanings: [], groupId: 'g', addedAt: 1, source: 'manual' } }, groups: { g: { id: 'g', wordIds: ['a'], manual: false, createdAt: 1 } }, stats: { a: { correct: 2, wrong: 1, level: 1, lastSeen: 123 } } }
test('legacy backup keeps IDs, definitions, group links and review history', () => {
  const result = normalizeState(legacy)
  assert.deepEqual(result.words, legacy.words)
  assert.deepEqual(result.stats, legacy.stats)
  assert.deepEqual(result.synonymSets, {})
  assert.equal(result.settings.threshold, 0.7)
})
test('invalid relationship fails before current data can be replaced', () => {
  assert.throws(() => normalizeState({ ...legacy, groups: { g: { ...legacy.groups.g, wordIds: ['missing'] } } }))
  assert.throws(() => normalizeState({ ...legacy, groups: {} }))
  assert.throws(() => normalizeState({ ...legacy, synonymSets: { s: { id: 's', name: 'x', notes: '', wordIds: ['nope'], createdAt: 1 } } }))
})
test('malformed stats, settings and learning records are rejected', () => {
  for (const patch of [{ stats: { a: { correct: '2', wrong: 0, level: 0 } } }, { settings: { threshold: 3 } }, { settings: { dictProviders: [{ id: 'custom', label: 'bad', enabled: 'yes' }] } }, { learning: { enabled: true, addCount: 0, traces: [null] } }]) assert.throws(() => normalizeState({ ...legacy, ...patch }))
})
test('saved dictionary rows keep their IDs, extra metadata and optional strings without applying form rules', () => {
  const read = (dictProviders: unknown) => normalizeState({ ...legacy, settings: { dictProviders } }).settings.dictProviders
  const row = { id: 'legacy', label: '未改名', enabled: false }
  const custom = {
    ...row, endpoint: 'old template', appId: ' id ', apiKey: '', glossPath: 'entry.text', extra: { version: 2 },
  }
  const omitted = decodeLibrary(JSON.stringify({ ...legacy, settings: {} })).state.settings
  assert.deepEqual(omitted.dictProviders, emptyLibrary().settings.dictProviders)
  assert.deepEqual(read([]), [])
  assert.deepEqual(read([row, custom, row]), [row, custom, row])
  for (const field of ['appId', 'apiKey', 'endpoint', 'glossPath']) {
    assert.deepEqual(read([{ ...row, [field]: undefined }]), [{ ...row, [field]: undefined }])
    for (const invalid of [null, 1, false, {}, []]) {
      assert.throws(() => read([row, { ...custom, [field]: invalid }]), /词典配置错误/)
    }
  }
  for (const invalid of [null, {}, [null], [{ ...row, id: 1 }], [{ ...row, label: null }], [{ ...row, enabled: 1 }]]) {
    assert.throws(() => read(invalid), /词典配置错误/)
  }
})

test('import keeps historical memory bounds and rejects malformed plans as a unit', () => {
  const plan = { stability: 3, difficulty: 5, lapses: 1 }
  const snapshot = (memory: unknown) => ({
    ...legacy, stats: { a: { ...legacy.stats.a, lastSeen: 100, dueAt: 200, memory } },
  })
  for (const memory of [plan, { ...plan, stability: 0.1, difficulty: 1 }, { ...plan, stability: 365, difficulty: 10 }]) {
    const data = snapshot(memory)
    assert.deepEqual(normalizeState(data).stats.a, data.stats.a)
  }
  for (const [key, values] of Object.entries({
    stability: [-1, NaN, Infinity, 366, 0.0999, 365.1, '3', true, null, undefined],
    difficulty: [0.999, 10.001, NaN, Infinity, '5', true, null, undefined],
    lapses: [-1, 0.1, '1', NaN, Infinity, false, null, undefined],
  })) {
    for (const value of values) {
      assert.throws(() => normalizeState(snapshot({ ...plan, [key]: value })), /复习计划格式错误/)
    }
  }
  for (const value of [null, 0, 'memory', [], {}]) {
    assert.throws(() => normalizeState(snapshot(value)), /复习计划格式错误/)
  }
})

test('v2 relationships, due dates and per-word notes survive round trip', () => {
  const v2 = { ...legacy, words: { a: { ...legacy.words.a, usageNote: 'take something offered', example: 'I accept your offer.' } }, groups: { g: { ...legacy.groups.g, kind: 'single' } }, synonymSets: { s: { id: 's', name: 'accept', notes: 'draft', wordIds: ['a'], createdAt: 2 } }, stats: { a: { ...legacy.stats.a, dueAt: 100000 } } }
  const result = normalizeState(JSON.parse(JSON.stringify(v2)))
  assert.deepEqual(result.words, v2.words)
  assert.deepEqual(result.relationArchive, Object.values(v2.synonymSets))
  assert.deepEqual(result.synonymSets, {})
  assert.equal(result.stats.a.dueAt, 100000)
})

test('old backups default offline; synonym mode and optional key survive validation', () => {
  assert.equal(normalizeState(legacy).settings.synonymMode, 'offline')
  const result = normalizeState({ ...legacy, settings: { synonymMode: 'verified', synonymApiKey: 'synthetic-key' } })
  assert.equal(result.settings.synonymMode, 'verified')
  assert.equal(result.settings.synonymApiKey, 'synthetic-key')
  assert.throws(() => normalizeState({ ...legacy, settings: { synonymMode: 'auto-merge' } }))
  assert.throws(() => normalizeState({ ...legacy, settings: { synonymApiKey: 'x'.repeat(257) } }))
})

test('backup rejects inherited keys and phantom relation members', () => {
  const hostile = structuredClone(legacy)
  Object.defineProperty(hostile.words, '__proto__', {
    value: { ...hostile.words.a, id: '__proto__' }, enumerable: true,
  })
  assert.throws(() => normalizeState(hostile), /单词数据/)
  assert.throws(() => normalizeState({
    ...legacy,
    synonymSets: { s: { id: 's', name: 'Invalid', notes: '', createdAt: 1, wordIds: ['a', 'constructor'] } },
  }), /近义词群关系/)
})

test('invalid relation archives are rejected without discarding data', () => {
  assert.throws(() => normalizeState({ ...legacy, relationArchive: {} }), /关系归档/)
})

test('opening a library preserves ambiguous historical and explicit member-list titles', () => {
  const word = (id: string) => ({ id, text: id, gloss: id, meanings: [], groupId: 'g', addedAt: 1, source: 'manual' as const })
  const words = Object.fromEntries(['bustle', 'bristle', 'rustle', 'prop'].map(id => [id, word(id)]))
  words.prop.groupId = 'h'
  const state = normalizeState({
    words, stats: {}, activity: {}, synonymSets: {},
    groups: {
      g: { id: 'g', name: 'bristle / bustle', wordIds: ['bustle', 'bristle', 'rustle'], manual: true, createdAt: 1 },
      h: { id: 'h', name: 'pro- / prop- family', wordIds: ['prop'], manual: true, createdAt: 1 },
    },
    customSets: {
      c: { id: 'c', name: '自定义组 · bustle / rustle …', nameSource: 'manual', notes: '', wordIds: ['bustle', 'rustle'], createdAt: 1 },
      d: { id: 'd', name: 'my / own', nameSource: 'manual', notes: '', wordIds: ['bristle', 'prop'], createdAt: 1 },
    },
    settings: { threshold: .7, dictProviders: [] }, learning: { enabled: false, addCount: 0, traces: [] },
  })
  assert.equal(state.groups.g.name, 'bristle / bustle')
  assert.equal(state.groups.h.name, 'pro- / prop- family')
  assert.deepEqual([state.customSets!.c.name, state.customSets!.c.nameSource], ['自定义组 · bustle / rustle …', 'manual'])
  assert.deepEqual(decodeLibrary(JSON.stringify(state)).state, state)
  assert.equal(state.customSets!.d.name, 'my / own')
})

test('empty, legacy and guide libraries cannot share mutable defaults', () => {
  const first = emptyLibrary()
  const guide = createGuideLibrary()
  const copy = normalizeState(legacy)
  first.settings.dictProviders[0].enabled = false
  first.learning.addCount = 5
  copy.settings.dictProviders[0].label = 'changed'
  assert.equal(guide.settings.dictProviders.length, 0)
  assert.equal(guide.learning.enabled, false)
  assert.equal(copy.learning.addCount, 0)
  assert.equal(copy.settings.dictProviders[0].enabled, true)
  assert.notEqual(emptyLibrary().settings.dictProviders[0].label, 'changed')
  assert.deepEqual(emptyLibrary().words, {})
})

test('only synonym imports migrate source notes and custom membership stays ordered', () => {
  const library = createGuideLibrary()
  const notes = '来源：Open English WordNet 2025 · example'
  const group = library.synonymSets['guide-near']
  group.notes = notes
  group.wordIds.push(group.wordIds[0])
  library.customSets = { c: { ...group, id: 'c' } }
  const migrated = normalizeState(library)
  assert.equal(migrated.synonymSets[group.id].provenance, notes)
  assert.equal(migrated.synonymSets[group.id].notes, '')
  assert.equal(migrated.customSets!.c.notes, notes)
  assert.deepEqual(migrated.customSets!.c.wordIds, group.wordIds.slice(0, 2))
  assert.equal(group.notes, notes)
  assert.equal(group.wordIds.length, 3)
})

test('invalid shared definition fields and optional word fields retain distinct errors', () => {
  const a = legacy.words.a
  for (const meanings of [[{ en: 'x' }], [{ en: 'x', pos: 'v.', zh: {} }], [null]]) {
    assert.throws(() => normalizeState({ ...legacy, words: { a: { ...a, meanings } } }), /单词数据不完整/)
  }
  assert.throws(() => normalizeState({ ...legacy, words: { a: { ...a, phonetic: [] } } }), /单词附加信息/)
  assert.throws(() => normalizeState({ ...legacy, customSets: [] }), /自定义组格式错误/)
})

test('decoding a private JSON tree and normalizing a borrowed object have the same repair rules', t => {
  const input = createGuideLibrary()
  input.synonymSets['guide-near'].wordIds.splice(1)
  const raw = JSON.stringify(input)
  const count = t.mock.method(globalThis, 'structuredClone', globalThis.structuredClone)
  const decoded = decodeLibrary(raw)
  assert.equal(count.mock.callCount(), 0)
  const borrowed = normalizeState(input)
  assert.deepEqual(decoded.state, borrowed)
  assert.equal(decoded.state.relationArchive?.[0].id, 'guide-near')
  assert.equal(decoded.state.synonymSets['guide-near'], undefined)
  borrowed.words['guide-adapt'].gloss = 'private change'
  borrowed.groups[borrowed.words['guide-adapt'].groupId].wordIds.length = 0
  assert.equal(JSON.stringify(input), raw)
})

test('consumers cannot widen the persisted mode and threshold rules at runtime', () => {
  assert.equal(Reflect.set(SYNONYM_MODES, SYNONYM_MODES.length, 'auto-merge'), false)
  assert.equal(Reflect.set(SHAPE_THRESHOLD, 'max', 1), false)
  assert.throws(() => normalizeState({ ...legacy, settings: { synonymMode: 'auto-merge' } }))
  assert.throws(() => normalizeState({ ...legacy, settings: { threshold: .99 } }))
})

test('migration rounds only valid mastery and keeps schedules, counts and borrowed inputs intact', () => {
  for (const level of [0, .49, .5, 1.2, 2.5, 3.5, 4.49, 4.5, 5]) {
    const stat = { ...legacy.stats.a, level, dueAt: 987, memory: { stability: .1, difficulty: 5, lapses: 1 } }
    const input = { ...legacy, stats: { a: stat } }
    const raw = JSON.stringify(input)
    for (const state of [normalizeState(input), decodeLibrary(raw).state]) {
      assert.deepEqual(state.stats.a, { ...stat, level: Math.round(level) })
    }
    assert.equal(JSON.stringify(input), raw)
  }
  for (const level of [-.01, 5.01]) {
    assert.throws(() => normalizeState({ ...legacy, stats: { a: { ...legacy.stats.a, level } } }), /学习记录/)
  }
})

test('unknown file formats are never interpreted as a legacy vocabulary', () => {
  for (const schemaVersion of [null, '1', -1, 0, 1.1, 2]) {
    const value = { ...legacy, schemaVersion }
    assert.throws(() => decodeLibrary(JSON.stringify(value)), /格式版本/)
    assert.throws(() => normalizeState(value), /格式版本/)
  }
})

test('portable documents omit provider metadata, credentials and template URLs without mutating private snapshots', () => {
  const state = emptyLibrary()
  const extra = { id:'custom', label:'Synthetic account', enabled:true, appId:'synthetic-id', apiKey:'synthetic-key',
    endpoint:'https://example.invalid/{word}?token=synthetic-param', extra: { token: 'synthetic-extra' } }
  state.settings.dictProviders.push(extra)
  state.settings.synonymMode = 'verified'
  state.settings.synonymApiKey = 'synthetic-synonyms'
  const raw = JSON.stringify(libraryDocument(state, 'portable'))
  assert.ok(!/synthetic|[aA]piKey|endpoint|dictProviders|synonymMode/i.test(raw))
  assert.deepEqual(JSON.parse(raw).settings, {threshold:state.settings.threshold})
  assert.deepEqual(decodeLibrary(JSON.stringify(libraryDocument(state))).state.settings.dictProviders.at(-1), extra)
  assert.equal(state.settings.synonymApiKey, 'synthetic-synonyms')
})
