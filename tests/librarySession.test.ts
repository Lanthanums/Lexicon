import assert from 'node:assert/strict'
import test, { mock } from 'node:test'
import { openManagementDraft } from '../src/lib/managementEdits'
import { emptyLibrary } from '../src/lib/libraryDefaults'
import { replaceDefinition, StaleDefinition } from '../src/lib/libraryEdits'
import { createLibrarySession, type LibraryApi } from '../src/store/librarySession'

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

test('published snapshots and references retained by edits cannot change between notifications', () => {
  const source = fixture()
  const { actions, subscribe } = createLibrarySession(source, feedback())
  const { getCurrentState, managementTransaction, recordAnswers } = actions
  const onChange = mock.fn()
  subscribe(onChange)
  const original = getCurrentState()
  source.words.a.gloss = 'outside'
  assert.equal(original.words.a.gloss, '能够')
  assert.equal(Reflect.set(original.words.a, 'gloss', 'outside'), false)
  assert.equal(Reflect.deleteProperty(original.groups.g.wordIds, '0'), false)
  assert.equal(onChange.mock.callCount(), 0)

  const { value, undo } = managementTransaction(draft => {
    draft.words.a.gloss = '能'
    draft.words.a.meanings = [{ pos: 'adj', en: 'capable' }]
    Object.freeze(draft.words.a.meanings)
    return draft.words.a
  })
  assert.equal(Reflect.set(value, 'gloss', 'outside'), false)
  assert.equal(Reflect.set(value.meanings[0], 'en', 'outside'), false)
  assert.equal(getCurrentState().words.a.gloss, '能')
  assert.equal(undo(), 'restored')
  assert.deepEqual(getCurrentState().words, original.words)
  const restored = getCurrentState()
  recordAnswers([{ wordId: 'a', correct: true }])
  assert.equal(getCurrentState().words, restored.words)
  assert.equal(Reflect.set(getCurrentState().stats.a.memory!, 'stability', -1), false)
  assert.equal(onChange.mock.callCount(), 3)
})

test('session and React readers expose readonly words, memberships and settings at compile time and runtime', () => {
  const { actions } = createLibrarySession(fixture(), feedback())
  const api: LibraryApi = { ...actions, state: actions.getCurrentState() }
  assert.throws(() => {
    // @ts-expect-error Direct writes bypass transaction validation.
    api.state.words.a.gloss = 'outside'
  }, TypeError)
  assert.throws(() => {
    // @ts-expect-error Published membership order is part of the snapshot.
    actions.getCurrentState().groups.g.wordIds.push('outside')
  }, TypeError)
  assert.throws(() => {
    // @ts-expect-error Changing a dictionary requires a session action.
    api.state.settings.dictProviders[0].enabled = false
  }, TypeError)
  actions.managementTransaction(draft => { draft.words.a.gloss = 'updated' })
  assert.equal(api.state.words.a.gloss, '能够')
  assert.equal(api.getCurrentState().words.a.gloss, 'updated')
})

test('settings actions own the provider copy and apply only requested synonym fields', () => {
  const { actions } = createLibrarySession(fixture(), feedback())
  const { changeDictionary, getCurrentState, setSynonymApiKey, setSynonymMode } = actions
  const provider = { id: 'x', label: 'original', enabled: true }
  changeDictionary({ type: 'add', provider })
  const signal = actions.dictionarySignal
  provider.label = 'changed'
  const previous = getCurrentState().settings
  assert.equal(previous.dictProviders.find(p => p.id === 'x')!.label, 'original')
  setSynonymApiKey(' updated ')
  assert.deepEqual(getCurrentState().settings, { ...previous, synonymApiKey: 'updated' })
  setSynonymMode('verified')
  assert.deepEqual(getCurrentState().settings, { ...previous, synonymApiKey: 'updated', synonymMode: 'verified' })
  assert.equal(actions.dictionarySignal, signal)
})

test('reclustering does not retain or freeze the preview worker response', () => {
  const { actions } = createLibrarySession(fixture(), feedback())
  const { words, groups, settings } = actions.getCurrentState()
  const clusters = [['a']]
  actions.recluster({ words, groups, threshold: settings.threshold, clusters })
  clusters[0].push('outside')
  assert.deepEqual(actions.getCurrentState().groups.g.wordIds, ['a'])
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
  const suggestion = { suggested: .93, f1: .8, positivePairs: 3 }
  const add = (n: number) => session.actions.managementTransaction(draft => { draft.learning.addCount += n })
  add(49)
  assert.equal(session.prepareSuggestion(), undefined)
  add(1)
  const first = session.prepareSuggestion()!
  assert.equal(first.request.words[0].text, 'able')
  add(1)
  first.complete(suggestion)
  assert.equal(getCurrentState().learning.traces.length, 0)
  const latest = session.prepareSuggestion()!
  latest.complete(suggestion)
  latest.complete(suggestion)
  assert.equal(session.prepareSuggestion(), undefined)
  assert.equal(getCurrentState().learning.traces.length, 1)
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
  add(49)
  session.prepareSuggestion()!.complete(null)
  assert.equal(getCurrentState().learning.traces.length, 1)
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

test('imports rebase learning cadence and late replies cannot consume a new library’s cycle', async () => {
  const stored = fixture()
  stored.learning.addCount = 99
  const session = createLibrarySession(fixture(), feedback(), {
    loadBeforeImport: async () => JSON.stringify(stored),
    saveBeforeImport: async () => 'saved' as const,
    importFits: () => true,
  })
  const { getCurrentState, managementTransaction, replaceLibrary, clearAll } = session.actions
  const add = (n: number) => managementTransaction(draft => { draft.learning.addCount += n })
  add(100)
  const stale = session.prepareSuggestion()!
  assert.equal(await replaceLibrary({ operation: 'restore' }), 'imported')
  assert.equal(session.prepareSuggestion(), undefined)
  add(1)
  const live = session.prepareSuggestion()!
  stale.complete(null)
  assert.deepEqual(getCurrentState().learning.traces, [])
  live.complete(null)
  assert.equal(getCurrentState().learning.traces.length, 1)
  clearAll()
  add(50)
  const failed = session.prepareSuggestion()!
  assert.equal(failed.fail(), true)
  assert.equal(failed.fail(), false)
  failed.complete(null)
  assert.deepEqual(getCurrentState().learning.traces, [])
  add(1)
  assert.equal(session.prepareSuggestion(), undefined)
  add(49)
  const disabled = session.prepareSuggestion()!
  session.actions.setLearningEnabled(false)
  session.actions.setLearningEnabled(true)
  disabled.complete(null)
  assert.equal(session.prepareSuggestion(), undefined)
  assert.deepEqual(getCurrentState().learning.traces, [])
})

test('an open draft blocks replacement even before publishing, independently of other drafts', async () => {
  const text = JSON.stringify(emptyLibrary())
  let finish!: (text: string) => void
  const saveBeforeImport = mock.fn(async () => 'saved' as const)
  const { actions } = createLibrarySession(fixture(), feedback(), {
    loadBeforeImport: () => new Promise<string>(resolve => { finish = resolve }),
    saveBeforeImport,
    importFits: () => true,
  })
  const active = actions.getCurrentState()
  const pending = actions.replaceLibrary({ operation: 'restore' })
  const first = actions.protectDraft()
  const second = actions.protectDraft()
  first()
  first()
  finish(text)
  assert.equal(await pending, 'draft-open')
  assert.equal(actions.getCurrentState(), active)
  assert.equal(await actions.replaceLibrary({ operation: 'import', text }), 'draft-open')
  assert.equal(saveBeforeImport.mock.callCount(), 0)
  second()
  assert.equal(await actions.replaceLibrary({ operation: 'import', text }), 'imported')
  assert.equal(saveBeforeImport.mock.callCount(), 1)
})

test('dictionary changes end only obsolete requests, identical edits keep the same scope', () => {
  const { actions } = createLibrarySession(fixture(), feedback())
  const { librarySignal, dictionarySignal } = actions
  const { undo } = actions.managementTransaction(draft => { draft.words.a.gloss = 'edited' })
  actions.setThreshold(.8)
  actions.changeDictionary({ type: 'toggle', id: 'youdao-web', enabled: true })
  assert.equal(actions.dictionarySignal, dictionarySignal)
  actions.changeDictionary({ type: 'toggle', id: 'youdao-web', enabled: false })
  const next = actions.dictionarySignal
  assert.equal(dictionarySignal.aborted, true)
  assert.equal(next.aborted, false)
  assert.equal(librarySignal.aborted, false)
  assert.equal(undo(), 'restored')
  assert.equal(actions.getCurrentState().settings.dictProviders[0].enabled, false)
  assert.equal(actions.dictionarySignal, next)
  const seen: AbortSignal[] = []
  librarySignal.addEventListener('abort', () => seen.push(actions.dictionarySignal))
  next.addEventListener('abort', () => seen.push(actions.librarySignal))
  actions.clearAll()
  assert.equal(seen[0], actions.dictionarySignal)
  assert.equal(seen[1], actions.librarySignal)
  assert.equal(next.aborted, true)
  assert.equal(librarySignal.aborted, true)
  assert.equal(actions.dictionarySignal.aborted, false)
})

test('manual group edits allocate fresh singleton IDs while a removal keeps the historical name', () => {
  const state = fixture()
  for (const id of ['b', 'c', 'd']) {
    const groupId = id === 'd' ? 'other' : 'g'
    state.words[id] = { ...state.words.a, id, text: id, groupId, addedAt: 2 }
  }
  state.groups.g.wordIds.push('b', 'c')
  state.groups.other = { id: 'other', wordIds: ['d'], createdAt: 1, manual: false }
  const ref = { kind: 'shape', id: 'g' } as const
  for (const scenario of ['save', 'merge', 'remove']) {
    const { actions } = createLibrarySession(state, feedback())
    const draft = openManagementDraft(actions.getCurrentState(), ref)
    const { undo } = scenario === 'remove'
      ? actions.removeGroupMember(ref, 'a')
      : scenario === 'merge'
        ? actions.mergeGroups({ ref }, { kind: 'isolated', id: 'd' }, 'custom')
        : actions.saveDraft({ ...draft, kind: 'custom' })
    const { words, groups } = actions.getCurrentState()
    if (scenario === 'remove') {
      assert.equal(words.a.groupId, 'single-a')
      assert.deepEqual(groups.g.wordIds, ['b', 'c'])
    } else {
      for (const id of ['a', 'b', 'c']) {
        assert.match(words[id].groupId, /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/)
        assert.deepEqual(groups[words[id].groupId].wordIds, [id])
      }
    }
    assert.equal(words.d.groupId, 'other')
    assert.equal(undo(), 'restored')
    assert.deepEqual(actions.getCurrentState().groups.g.wordIds, ['a', 'b', 'c'])
  }
})
