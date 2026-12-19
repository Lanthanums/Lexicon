import assert from 'node:assert/strict'
import test, { mock } from 'node:test'
import { emptyLibrary } from '../src/lib/libraryDefaults'
import { replaceDefinition, StaleDefinition } from '../src/lib/libraryEdits'
import { thresholdRequest } from '../src/lib/learn'
import { createLibrarySession } from '../src/store/librarySession'

function fixture() {
  const state = emptyLibrary()
  state.words.a = {
    id: 'a', text: 'able', gloss: '能够', source: 'manual', meanings: [], addedAt: 1, groupId: 'g',
  }
  state.groups.g = { id: 'g', wordIds: ['a'], createdAt: 1, manual: false }
  return state
}

function feedback() {
  return { undone: mock.fn(), undoFailed: mock.fn(), applied: mock.fn() }
}

test('each provider has one current snapshot, synchronous results, isolated subscriptions and one-shot undo', () => {
  const source = fixture()
  const events = feedback()
  const main = createLibrarySession(source, events)
  const guide = createLibrarySession(source, feedback())
  const { getCurrentState, managementTransaction, setThreshold } = main.actions
  assert.notEqual(getCurrentState().words, source.words)
  let renders = 0
  const unsubscribe = main.subscribe(() => { renders++ })
  const { undo, value } = managementTransaction(draft => {
    draft.words.a.gloss = '能'
    return 42
  })
  assert.equal(value, 42)
  assert.equal(getCurrentState().words.a.gloss, '能')
  assert.deepEqual(source, guide.actions.getCurrentState())
  setThreshold(.92)
  assert.equal(undo(), 'restored')
  assert.equal(undo(), 'unchanged')
  assert.equal(events.undone.mock.callCount(), 1)
  assert.equal(getCurrentState().words.a.gloss, source.words.a.gloss)
  assert.equal(getCurrentState().settings.threshold, .92)
  assert.equal(renders, 3)
  unsubscribe()
  main.actions.clearAll()
  assert.deepEqual(getCurrentState(), emptyLibrary())
  assert.equal(renders, 3)
})

test('invalid edits and undo conflicts cannot publish partial state', () => {
  const events = feedback()
  const { actions } = createLibrarySession(fixture(), events)
  const initial = actions.getCurrentState()
  assert.throws(() => actions.managementTransaction(draft => { draft.words.a.text = '' }))
  assert.equal(actions.getCurrentState(), initial)
  const { undo } = actions.managementTransaction(draft => { draft.words.a.gloss = '能' })
  actions.managementTransaction(draft => { draft.words.a.gloss = '已改' })
  const edited = actions.getCurrentState()
  assert.equal(undo(), 'unchanged')
  assert.equal(events.undoFailed.mock.callCount(), 1)
  assert.equal(actions.getCurrentState(), edited)
  const restore = actions.deleteManaged('word', 'a')
  assert.equal(actions.getCurrentState().words.a, undefined)
  assert.equal(restore(), 'restored')
  assert.equal(actions.getCurrentState().words.a.gloss, '已改')
})

test('learning suggestions are count-bound and applying a trace publishes settings and acknowledgement together', () => {
  const events = feedback()
  const session = createLibrarySession(fixture(), events)
  const { getCurrentState, applyTrace, ackTrace, removeTrace, clearTraces } = session.actions
  const request = thresholdRequest(getCurrentState())
  const suggestion = { suggested: .93, f1: .8, positivePairs: 3 }
  session.receiveSuggestion(1, request, suggestion)
  assert.equal(getCurrentState().learning.traces.length, 0)
  session.receiveSuggestion(0, request, suggestion)
  const id = getCurrentState().learning.traces[0].id
  ackTrace(id)
  assert.equal(getCurrentState().learning.traces[0].ack, true)
  applyTrace('missing')
  applyTrace(id)
  assert.equal(getCurrentState().settings.threshold, .93)
  assert.equal(getCurrentState().learning.traces[0].applied, true)
  assert.deepEqual(events.applied.mock.calls.map(c => c.arguments), [[.93]])
  removeTrace(id)
  assert.equal(getCurrentState().learning.traces.length, 0)
  session.receiveSuggestion(0, request, null)
  clearTraces()
  assert.equal(getCurrentState().learning.traces.length, 0)
})

test('replacement serializes writes, rejects stale results and releases the lock after every exit', async () => {
  let confirm!: (result: 'saved') => void
  const pending = new Promise<'saved'>(resolve => { confirm = resolve })
  const recovery = {
    loadBeforeImport: async () => JSON.stringify(emptyLibrary()),
    saveBeforeImport: async () => pending,
    importFits: () => true,
  }
  const { actions } = createLibrarySession(fixture(), feedback(), recovery)
  const restore = { operation: 'restore' } as const
  const source = { operation: 'import', text: JSON.stringify(emptyLibrary()) } as const
  const operation = actions.replaceLibrary(source)
  assert.equal(await actions.replaceLibrary(restore), 'busy')
  actions.setThreshold(.8)
  confirm('saved')
  assert.equal(await operation, 'stale')
  assert.equal(actions.getCurrentState().settings.threshold, .8)
  const edited = actions.getCurrentState()
  assert.equal(await actions.replaceLibrary({ operation: 'import', text: 'broken' }), 'invalid')
  recovery.importFits = () => false
  assert.equal(await actions.replaceLibrary(source), 'too-large')
  recovery.importFits = () => true
  recovery.saveBeforeImport = async () => { throw new Error('No space') }
  assert.equal(await actions.replaceLibrary(restore), 'recovery-failed')
  assert.equal(actions.getCurrentState(), edited)
  recovery.saveBeforeImport = async () => 'saved' as const
  assert.equal(await actions.replaceLibrary(restore), 'imported')
  assert.deepEqual(actions.getCurrentState().words, {})
})

test('a practice session has no access to personal recovery copies', async () => {
  const { actions } = createLibrarySession(fixture(), feedback())
  const initial = actions.getCurrentState()
  assert.equal(await actions.replaceLibrary({ operation: 'restore' }), 'invalid')
  assert.equal(await actions.replaceLibrary({ operation: 'import', text: JSON.stringify(emptyLibrary()) }), 'invalid')
  assert.equal(actions.getCurrentState(), initial)
})

test('a multi-word question notifies subscribers once and skipped answers do not publish', () => {
  const library = fixture()
  library.words.b = { ...library.words.a, id: 'b', text: 'cable' }
  library.groups.g.wordIds.push('b')
  const { actions, subscribe } = createLibrarySession(library, feedback())
  const changes = mock.fn()
  subscribe(changes)
  actions.recordAnswers([])
  actions.recordAnswers([{ wordId: 'a', correct: true }, { wordId: 'b', correct: false }])
  assert.equal(changes.mock.callCount(), 1)
  const { stats, activity } = actions.getCurrentState()
  assert.equal(stats.a.correct, 1)
  assert.equal(stats.b.wrong, 1)
  assert.equal(Object.values(activity).reduce((sum, day) => sum + day.reviewed, 0), 2)
})

test('the editor can distinguish independent recovery from restoring membership', () => {
  const state = fixture()
  for (const id of ['b', 'c']) {
    state.groups.g.wordIds.push(id)
    state.words[id] = { ...state.words.a, id, text: id }
  }
  const events = feedback()
  const { actions } = createLibrarySession(state, events)
  const undo = actions.deleteManaged('word', 'a')
  actions.managementTransaction(draft => { draft.groups.g.notes = 'later edit' })
  assert.equal(undo(), 'independent')
  assert.equal(undo(), 'unchanged')
  const saved = actions.getCurrentState()
  assert.deepEqual(saved.groups.g.wordIds, ['b', 'c'])
  assert.equal(saved.groups.g.notes, 'later edit')
  assert.notEqual(saved.words.a.groupId, 'g')
  assert.deepEqual(events.undone.mock.calls.map(call => call.arguments), [[true]])
})

test('undo belongs to the library where the operation committed, even with reused or absent IDs', async () => {
  const recovery = {
    loadBeforeImport: async () => JSON.stringify(emptyLibrary()),
    saveBeforeImport: async () => 'saved' as const,
    importFits: () => true,
  }
  for (const operation of ['clear', 'import', 'restore'] as const) {
    const events = feedback()
    const { actions, subscribe } = createLibrarySession(fixture(), events, recovery)
    const owner = actions.librarySignal
    const undo = actions.deleteManaged('word', 'a')
    assert.equal(actions.librarySignal, owner)
    assert.equal(owner.aborted, false)
    if (operation === 'clear') actions.clearAll()
    else if (operation === 'import') {
      assert.equal(await actions.replaceLibrary({ operation, text: JSON.stringify(emptyLibrary()) }), 'imported')
    } else assert.equal(await actions.replaceLibrary({ operation }), 'imported')
    assert.equal(owner.aborted, true)
    assert.notEqual(actions.librarySignal, owner)
    assert.equal(actions.librarySignal.aborted, false)
    const current = actions.getCurrentState()
    const listener = mock.fn()
    subscribe(listener)
    assert.equal(undo(), 'unchanged', operation)
    assert.equal(actions.getCurrentState(), current)
    assert.deepEqual(current.words, {})
    assert.equal(events.undone.mock.callCount(), 0)
    assert.equal(listener.mock.callCount(), 0)
  }

  const { actions } = createLibrarySession(fixture(), feedback(), recovery)
  const { undo } = actions.managementTransaction(draft => { draft.words.a.gloss = '新释义' })
  const text = JSON.stringify(actions.getCurrentState())
  assert.equal(await actions.replaceLibrary({ operation: 'import', text }), 'imported')
  assert.equal(undo(), 'unchanged')
  assert.equal(actions.getCurrentState().words.a.gloss, '新释义')
  const currentUndo = actions.deleteManaged('word', 'a')
  assert.equal(await actions.replaceLibrary({ operation: 'import', text: 'invalid' }), 'invalid')
  assert.equal(currentUndo(), 'restored')
})

test('definition retries detect concurrent content edits while preserving new notes and membership', () => {
  const state = fixture()
  const original = state.words.a
  const result = { text: 'able', gloss: '能', phonetic: '/a/', meanings: [{ pos: 'adj.', en: 'capable' }] }
  for (const change of [
    { text: 'cable' }, { addedAt: 2 }, { gloss: '可以' }, { source: 'api' as const },
    { phonetic: '/e/' }, { meanings: [{ pos: 'adj.', en: 'updated' }] },
  ]) {
    const draft = fixture()
    Object.assign(draft.words.a, change)
    const before = structuredClone(draft)
    assert.throws(() => replaceDefinition(draft, original, result), StaleDefinition)
    assert.deepEqual(draft, before)
  }
  const latest = { ...state, words: { a: { ...original, usageNote: 'later', groupId: 'new' } } }
  replaceDefinition(latest, original, result)
  assert.deepEqual(latest.words.a, { ...original, ...result, usageNote: 'later', groupId: 'new' })
  assert.notEqual(latest.words.a.meanings, result.meanings)
})
