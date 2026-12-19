import { emptyLibrary } from '../src/lib/libraryDefaults'
import { createGuideLibrary } from '../src/sections/tutorial'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { normalizeState } from '../src/lib/state'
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

test('opening a library clears automatic titles that an older editor stored as names', async () => {
  const { migrateLibrary } = await import('../src/lib/state')
  const word = (id: string) => ({ id, text: id, gloss: id, meanings: [], groupId: 'g', addedAt: 1, source: 'manual' as const })
  const words = Object.fromEntries(['bustle', 'bristle', 'rustle', 'prop'].map(id => [id, word(id)]))
  const state = migrateLibrary({
    words, stats: {}, activity: {}, synonymSets: {},
    groups: {
      g: { id: 'g', name: 'bristle / bustle', wordIds: ['bustle', 'bristle', 'rustle'], manual: true, createdAt: 1 },
      h: { id: 'h', name: 'pro- / prop- family', wordIds: ['prop'], manual: true, createdAt: 1 },
    },
    customSets: {
      c: { id: 'c', name: '自定义组 · bustle / rustle …', nameSource: 'manual', notes: '', wordIds: ['bustle', 'rustle'], createdAt: 1 },
      d: { id: 'd', name: 'my / own', nameSource: 'manual', notes: '', wordIds: ['bustle', 'rustle'], createdAt: 1 },
    },
    settings: { threshold: .7, dictProviders: [] }, learning: { enabled: false, addCount: 0, traces: [] },
  })
  assert.equal(state.groups.g.name, undefined)
  assert.equal(state.groups.h.name, 'pro- / prop- family')
  assert.deepEqual([state.customSets!.c.name, state.customSets!.c.nameSource], ['', 'auto'])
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
