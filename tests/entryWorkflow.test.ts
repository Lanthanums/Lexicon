import assert from 'node:assert/strict'
import test, { mock } from 'node:test'
import { saveEntryBatch } from '../src/lib/batchEntry'
import type { EntryBatch } from '../src/lib/entryLookup'
import { emptyLibrary } from '../src/lib/libraryDefaults'
import { createLibrarySession } from '../src/store/librarySession'

function input(text: string) {
  return { text, source: 'api' as const, meanings: [], gloss: '释义' }
}

function batch(...texts: string[]): EntryBatch {
  return {
    items: texts.map(text => ({ id: 'new-' + text, text, input: input(text) })),
    startedAt: 100, date: '2026-12-19', invalid: [], remaining: [], repeated: 0,
  }
}

function fixture(...texts: string[]) {
  const state = emptyLibrary()
  for (const text of texts) {
    state.words[text] = { ...input(text), id: text, addedAt: 1, groupId: text }
    state.groups[text] = { id: text, wordIds: [text], manual: false, createdAt: 1 }
  }
  const { actions } = createLibrarySession(state, { undone: mock.fn(), undoFailed: mock.fn(), applied: mock.fn() })
  const controller = new AbortController()
  const options: Parameters<typeof saveEntryBatch>[1] = {
    signal: controller.signal, getCurrentState: actions.getCurrentState,
    commit: actions.managementTransaction,
    evidence: { lookup: async () => [], verify: async () => new Set() },
    planning: () => () => {},
    review: async () => assert.fail('unexpected review'),
  }
  return { options, actions, controller }
}

test('the final report counts same-batch shape joins and overlapping senses once per word', async () => {
  const { options, actions } = fixture('shore', 'lender')
  options.evidence.lookup = async text => text !== 'bank' ? [] : ['shore', 'lender'].map(term =>
    ({ id: term, pos: 'noun', definition: term, terms: ['bank', term] }))
  const submitted = batch('effluent', 'affluent', 'bank', 'shore', 'instrument')
  const commit = mock.fn(options.commit)
  const result = await saveEntryBatch(submitted, { ...options, commit })
  assert.equal(commit.mock.callCount(), 1)
  assert.deepEqual(result, {
    added: 4, shapes: 2, isolated: 1, multiple: [{ id: 'new-bank', text: 'bank', count: 2 }],
    missing: [], duplicates: 1, nearIssue: undefined, synonymWords: 1, synonymGroups: 2,
    single: undefined, target: 'new-bank',
  })
  const saved = actions.getCurrentState()
  assert.equal(saved.learning.addCount, 4)
  assert.deepEqual(saved.activity[submitted.date], { added: 4, reviewed: 0 })
  assert.equal(saved.words['new-instrument'].addedAt, 104)
})

test('committing an entry takes a private copy of its lookup meanings', async () => {
  const { options, actions } = fixture()
  const submitted = batch('able')
  const meanings = [{ pos: 'adj', en: 'capable' }]
  submitted.items[0].input!.meanings = meanings
  await saveEntryBatch(submitted, options)
  meanings[0].en = 'outside'
  assert.equal(actions.getCurrentState().words['new-able'].meanings[0].en, 'capable')
})

test('a review is reused only while the visible group membership and definitions still match', async () => {
  const { options, actions } = fixture('dare', 'care')
  const decisions: [boolean, string][] = []
  options.review = async task => {
    assert.ok(task.kind === 'shape')
    assert.ok(!('draft' in task))
    decisions.push([task.changed, task.options[0].members[0].gloss])
    if (!task.changed) {
      actions.managementTransaction(draft => { draft.words.dare.gloss = '敢于' })
    } else {
      actions.managementTransaction(draft => { draft.words.care.example = 'Take care.' })
    }
    return { kind: 'group', id: task.changed ? 'care' : 'dare' }
  }
  const result = await saveEntryBatch(batch('fare'), options)
  assert.deepEqual(decisions, [[false, '释义'], [true, '敢于']])
  assert.equal(result?.shapes, 1)
  assert.equal(actions.getCurrentState().words['new-fare'].groupId, 'care')
  assert.equal(actions.getCurrentState().words.care.example, 'Take care.')
})

test('a concurrent insertion becomes a duplicate and preserves the other writer’s definition', async () => {
  const { options, actions } = fixture()
  const commit = mock.fn(options.commit)
  options.evidence.lookup = async () => {
    actions.managementTransaction(draft => {
      draft.words.old = { ...input('rose'), id: 'old', groupId: 'g', addedAt: 12, gloss: '玫瑰' }
      draft.groups.g = { id: 'g', wordIds: ['old'], manual: false, createdAt: 12 }
    })
    return []
  }
  const result = await saveEntryBatch(batch('rose'), { ...options, commit })
  assert.equal(commit.mock.callCount(), 0)
  assert.equal(result?.duplicates, 1)
  assert.equal(result?.target, 'old')
  assert.equal(actions.getCurrentState().words.old.gloss, '玫瑰')
})

test('manual glosses and missing words use a private draft and cancellation discards all work', async () => {
  const { options, controller, actions } = fixture('dare', 'care')
  const submitted = batch('rose', 'skipped', 'fare')
  delete submitted.items[0].input
  delete submitted.items[1].input
  const before = structuredClone(submitted)
  options.review = async task => {
    if (task.kind === 'gloss') return { kind: 'gloss', values: { 'new-rose': ' 玫瑰 ' } }
    controller.abort()
    return { kind: 'group', id: 'care' }
  }
  await assert.rejects(saveEntryBatch(submitted, options), { name: 'AbortError' })
  assert.deepEqual(submitted, before)
  assert.deepEqual(Object.keys(actions.getCurrentState().words), ['dare', 'care'])
  const fresh = fixture()
  fresh.options.review = async () => ({ kind: 'gloss', values: { 'new-rose': ' 玫瑰 ' } })
  fresh.options.evidence.lookup = async () => { throw new Error('offline source unavailable') }
  const result = await saveEntryBatch(submitted, fresh.options)
  assert.equal(result?.nearIssue, 'offline')
  assert.deepEqual(result?.missing, ['skipped'])
  assert.equal(fresh.actions.getCurrentState().words['new-rose'].gloss, '玫瑰')
  assert.equal(fresh.actions.getCurrentState().words['new-rose'].source, 'manual')
  assert.deepEqual(submitted, before)
})

test('later entries can find newly indexed lemmas and extend a group created earlier in this batch', async () => {
  const { options, actions } = fixture()
  options.evidence.lookup = async () => [{
    id: 'still', pos: 'adj', definition: 'still', terms: ['calm', 'peaceful', 'tranquil'],
  }]
  const result = await saveEntryBatch(batch('calm', 'peaceful', 'tranquil'), options)
  assert.equal(result?.synonymGroups, 1)
  assert.equal(result?.synonymWords, 3)
  assert.equal(result?.isolated, 0)
  assert.deepEqual(Object.values(actions.getCurrentState().synonymSets).map(group => group.wordIds),
    [['new-calm', 'new-peaceful', 'new-tranquil']])
})
