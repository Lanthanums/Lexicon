import { dictionarySettings } from '../src/lib/dictionaryProviders'
import assert from 'node:assert/strict'
import test, { mock } from 'node:test'
import { editableWord, openManagementDraft } from '../src/lib/managementEdits'
import { emptyLibrary } from '../src/lib/libraryDefaults'
import { decodeLibrary } from '../src/lib/state'
import { inspectClusters, replaceDefinition, StaleDefinition } from '../src/lib/libraryEdits'
import { createLibrarySession, type LibraryApi } from '../src/store/librarySession'

function fixture() {
  const state = emptyLibrary()
  state.words.a = {
    id: 'a', text: 'able', gloss: '能够', source: 'manual', meanings: [], addedAt: 1, groupId: 'g',
  }
  state.groups.g = { id: 'g', wordIds: ['a'], createdAt: 1, manual: false }
  return state
}

const prepared = { commit: () => true, rollback: async () => {} }
const prepareRecovery = async () => prepared

function feedback() {
  return { undone: mock.fn(), undoFailed: mock.fn(), applied: mock.fn() }
}

type Actions = ReturnType<typeof createLibrarySession>['actions']

function changeGloss(actions: Actions, gloss: string) {
  const word = actions.getCurrentState().words.a
  return actions.replaceDefinition(word, { text: word.text, gloss, meanings: [] }, actions.dictionarySignal)
}

async function addWords(actions: Actions, count: number) {
  const start = actions.getCurrentState().learning.addCount
  const items = Array.from({ length: count }, (_, i) => {
    const text = 'term' + (start + i)
    return { id: text, text, input: { text, gloss: '示例', meanings: [], source: 'manual' as const } }
  })
  const result = await actions.saveEntryBatch(
    { items, date: '2026-12-19', startedAt: start, invalid: [], remaining: [], repeated: 0 },
    {
      signal: new AbortController().signal,
      evidence: { lookup: async () => [], verify: async () => new Set() },
      planning: () => () => {},
      review: async () => ({ kind: 'group', id: '' }),
    },
  )
  assert.equal(result?.added, count)
}

test('each provider has one current snapshot, synchronous results, isolated subscriptions and one-shot undo', () => {
  const source = fixture()
  const events = feedback()
  const main = createLibrarySession(source, events)
  const guide = createLibrarySession(source, feedback())
  const { getCurrentState, setThreshold } = main.actions
  assert.notEqual(getCurrentState().words, source.words)
  let renders = 0
  const unsubscribe = main.subscribe(() => { renders++ })
  const { undo } = changeGloss(main.actions, '能')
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

test('a freshly decoded library transfers ownership once while a borrowed library stays editable', () => {
  const source = fixture()
  const { state } = decodeLibrary(JSON.stringify(source))
  const live = createLibrarySession({ owned: state }, feedback()).actions
  assert.equal(live.getCurrentState(), state)
  assert.ok(Object.isFrozen(state.words.a.meanings))
  assert.ok(Object.isFrozen(state.settings.dictProviders))
  const borrowed = createLibrarySession(source, feedback()).actions
  source.words.a.gloss = '外部修改'
  assert.equal(borrowed.getCurrentState().words.a.gloss, '能够')
  live.clearAll()
  assert.equal(live.getCurrentState().words.a, undefined)
  assert.equal(borrowed.getCurrentState().words.a.gloss, '能够')
})

test('published snapshots and references retained by edits cannot change between notifications', () => {
  const source = fixture()
  const { actions, subscribe } = createLibrarySession(source, feedback())
  const { getCurrentState, recordAnswers } = actions
  const onChange = mock.fn()
  subscribe(onChange)
  const original = getCurrentState()
  source.words.a.gloss = 'outside'
  assert.equal(original.words.a.gloss, '能够')
  assert.equal(Reflect.set(original.words.a, 'gloss', 'outside'), false)
  assert.equal(Reflect.deleteProperty(original.groups.g.wordIds, '0'), false)
  assert.equal(onChange.mock.callCount(), 0)

  const meanings = [{ pos: 'adj', en: 'capable' }]
  Object.freeze(meanings)
  const { undo } = actions.replaceDefinition(original.words.a, { text: 'able', gloss: '能', meanings }, actions.dictionarySignal)
  const value = getCurrentState().words.a
  meanings[0].en = 'outside'
  assert.equal(value.meanings[0].en, 'capable')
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

test('a review freezes new records without revisiting published activity or unchanged word stats', t => {
  const source = fixture()
  source.activity['2024-02-29'] = { added: 1, reviewed: 2 }
  source.words.b = { ...source.words.a, id: 'b', text: 'bake', groupId: 'other' }
  source.groups.other = { id: 'other', wordIds: ['b'], manual: false, createdAt: 1 }
  source.stats.b = { level: 1, correct: 1, wrong: 1 }
  const { actions } = createLibrarySession(source, feedback())
  const before = actions.getCurrentState()
  const earlier = before.activity['2024-02-29']
  const freeze = t.mock.method(Object, 'freeze', Object.freeze)
  t.mock.method(Date, 'now', () => new Date(2024, 2, 1, 12).getTime())
  actions.recordAnswers([{ wordId: 'a', correct: true }])
  const after = actions.getCurrentState()
  assert.equal(after.activity['2024-02-29'], earlier)
  assert.equal(after.stats.b, before.stats.b)
  assert.equal(after.activity['2024-03-01'].reviewed, 1)
  assert.ok(Object.isFrozen(after.activity['2024-03-01']))
  assert.ok(after.stats.a.memory && Object.isFrozen(after.stats.a.memory))
  assert.ok(!freeze.mock.calls.some(({ arguments: [value] }) => value === earlier || value === before.stats.b))
})

test('session and React readers expose readonly words, memberships and settings at compile time and runtime', () => {
  const { actions } = createLibrarySession(fixture(), feedback())
  const api: LibraryApi = { ...actions, state: actions.getCurrentState() }
  // @ts-expect-error Components cannot request arbitrary writes to the live library.
  assert.equal(api.managementTransaction, undefined)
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
  changeGloss(actions, 'updated')
  assert.equal(api.state.words.a.gloss, '能够')
  assert.equal(api.getCurrentState().words.a.gloss, 'updated')
})

test('settings actions own the provider copy and apply only requested synonym fields', () => {
  const { actions } = createLibrarySession(fixture(), feedback())
  const { changeDictionary, getCurrentState, setSynonymApiKey, setSynonymMode } = actions
  const provider = { label: 'original', endpoint: 'https://example.invalid/{word}', appId: '', apiKey: '', glossPath: '' }
  assert.ok(changeDictionary({ type: 'custom', fields: provider }, actions.dictionarySignal))
  const signal = actions.dictionarySignal
  provider.label = 'changed'
  const previous = getCurrentState().settings
  assert.equal(previous.dictProviders.find(p => p.endpoint === provider.endpoint)!.label, 'original')
  setSynonymApiKey(' updated ')
  assert.deepEqual(getCurrentState().settings, { ...previous, synonymApiKey: 'updated' })
  setSynonymMode('verified')
  assert.deepEqual(getCurrentState().settings, { ...previous, synonymApiKey: 'updated', synonymMode: 'verified' })
  assert.equal(actions.dictionarySignal, signal)
})

test('dictionary changes cannot act twice on siblings with the same stored ID', () => {
  const source = fixture()
  source.settings.dictProviders = ['first', 'second'].map(label => ({
    id: 'custom-old', label, enabled: true, endpoint: 'https://example.invalid/{word}',
  }))
  const { actions } = createLibrarySession(source, feedback())
  const { getCurrentState, changeDictionary, dictionarySignal } = actions
  const { key } = dictionarySettings(getCurrentState().settings.dictProviders).rows[0]
  const remove = { type: 'remove', key } as const
  actions.recordAnswers([{ wordId: 'a', correct: true }])
  assert.equal(changeDictionary(remove, dictionarySignal), true)
  const after = getCurrentState()
  assert.equal(changeDictionary(remove, dictionarySignal), false)
  assert.equal(getCurrentState(), after)
  assert.equal(after.settings.dictProviders[0].label, 'second')
  assert.equal(changeDictionary(remove, actions.dictionarySignal), true)
  assert.deepEqual(getCurrentState().settings.dictProviders, [])
})

test('promoting indistinguishable providers keeps requests live but imported metadata distinguishes siblings', () => {
  const source = fixture()
  const row = { id: 'custom-1', label: 'First', enabled: true, extra: { location: 1 } }
  const other = { ...row, extra: { location: 2 } }
  source.settings.dictProviders = [row, structuredClone(row), other, structuredClone(row)]
  const { actions, subscribe } = createLibrarySession(source, feedback())
  const changed = mock.fn()
  subscribe(changed)
  const { dictionarySignal, changeDictionary, getCurrentState } = actions
  const before = getCurrentState()
  const { rows } = dictionarySettings(before.settings.dictProviders)
  const prefer = (index: number) => changeDictionary({ type: 'prefer', key: rows[index].key }, dictionarySignal)
  assert.equal(prefer(0), false)
  assert.equal(prefer(1), true)
  assert.equal(getCurrentState(), before)
  assert.equal(changed.mock.callCount(), 0)
  assert.equal(dictionarySignal.aborted, false)
  assert.equal(prefer(3), true)
  assert.equal(changed.mock.callCount(), 1)
  assert.equal(dictionarySignal.aborted, true)
  assert.deepEqual(getCurrentState().settings.dictProviders, [row, row, row, other])
})

test('saving unchanged preferences succeeds without publishing an edit or retiring providers', () => {
  const { actions, subscribe } = createLibrarySession(fixture(), feedback())
  const changes = mock.fn()
  subscribe(changes)
  const initial = actions.getCurrentState()
  const firstRow = dictionarySettings(initial.settings.dictProviders).rows[0]
  actions.setThreshold(initial.settings.threshold)
  actions.setSynonymMode('offline')
  actions.setLearningEnabled(initial.learning.enabled)
  actions.clearTraces()
  assert.ok(actions.setSynonymApiKey('   '))
  assert.ok(actions.changeDictionary({ type: 'toggle', key: firstRow.key, enabled: firstRow.provider.enabled }, actions.dictionarySignal))
  assert.equal(actions.getCurrentState(), initial)
  assert.equal(changes.mock.callCount(), 0)

  const [preset] = dictionarySettings(initial.settings.dictProviders).missingPresets
  const saved = { type: 'credentials', preset, appId: 'test', apiKey: 'synthetic' } as const
  assert.ok(actions.changeDictionary(saved, actions.dictionarySignal))
  assert.ok(actions.setSynonymApiKey('synthetic'))
  const owner = actions.dictionarySignal
  const state = actions.getCurrentState()
  const row = dictionarySettings(state.settings.dictProviders).rows.find(r => r.preset === preset)!
  assert.ok(actions.changeDictionary({ ...saved, key: row.key, appId: ' test ' }, owner))
  assert.ok(actions.setSynonymApiKey(' synthetic '))
  assert.equal(actions.getCurrentState(), state)
  assert.equal(actions.dictionarySignal, owner)
  assert.equal(changes.mock.callCount(), 2)
})

test('a key that exceeds the import limit cannot make a live library unreadable', () => {
  const { actions } = createLibrarySession(fixture(), feedback())
  const key = 'k'.repeat(256)
  assert.equal(actions.setSynonymApiKey(' ' + key + ' '), true)
  const before = actions.getCurrentState()
  assert.equal(actions.setSynonymApiKey(key + 'x'), false)
  assert.equal(actions.getCurrentState(), before)
  const reopened = decodeLibrary(JSON.stringify(before)).state
  assert.equal(reopened.settings.synonymApiKey, key)
  assert.equal(actions.setSynonymApiKey('  '), true)
  assert.equal(actions.getCurrentState().settings.synonymApiKey, '')
})

test('changing a preview after inspection cannot publish a partial regrouping', () => {
  const { actions, subscribe } = createLibrarySession(fixture(), feedback())
  const before = actions.getCurrentState()
  const { words, groups, settings } = before
  const clusters = [['a']]
  assert.throws(() => {
    // @ts-expect-error A request without the worker result is never a committable preview.
    actions.recluster({ words, groups, threshold: settings.threshold })
  }, /重新分组/)
  const preview = { words, groups, threshold: settings.threshold, clusters }
  const listener = mock.fn()
  subscribe(listener)
  const inspected = inspectClusters(preview, clusters)
  assert.deepEqual(inspected, { ...preview, multi: 0, grouped: 0 })
  clusters.pop()
  assert.throws(() => actions.recluster(inspected), /分组预览/)
  assert.equal(actions.getCurrentState(), before)
  assert.equal(listener.mock.callCount(), 0)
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
  const draft = openManagementDraft(initial, { kind: 'isolated', id: 'a' })
  const invalid = { ...editableWord(initial.words.a), gloss: '' }
  assert.throws(() => actions.saveDraft({ ...draft, edits: { a: invalid } }), /释义不能为空/)
  assert.equal(actions.getCurrentState(), initial)
  const { undo } = changeGloss(actions, '能')
  changeGloss(actions, '已改')
  const edited = actions.getCurrentState()
  assert.equal(undo(), 'unchanged')
  assert.equal(events.undoFailed.mock.callCount(), 1)
  assert.equal(actions.getCurrentState(), edited)
  const restore = actions.deleteManaged('word', 'a')
  assert.equal(actions.getCurrentState().words.a, undefined)
  assert.equal(restore(), 'restored')
  assert.equal(actions.getCurrentState().words.a.gloss, '已改')
})

test('a historical suggestion can be retained even if it cannot become a readable setting', () => {
  const input = fixture()
  input.learning.traces = [0.49, 0.99, 0.5, 0.745, 0.95].map((suggested, i) => ({
    id: String(i), at: i, suggested, previous: 0.7, f1: 0.8, wordCount: 2, groupCount: 1, applied: false,
  }))
  const events = feedback()
  const { actions } = createLibrarySession(decodeLibrary(JSON.stringify(input)).state, events)
  const original = actions.getCurrentState()
  for (const trace of original.learning.traces.slice(0, 2)) actions.applyTrace(trace)
  for (const value of [0.499, 0.951, NaN, -Infinity]) actions.setThreshold(value)
  assert.equal(actions.getCurrentState(), original)
  assert.equal(events.applied.mock.callCount(), 0)
  for (const trace of original.learning.traces.slice(2)) {
    actions.applyTrace(trace)
    const reopened = decodeLibrary(JSON.stringify(actions.getCurrentState())).state
    assert.equal(reopened.settings.threshold, trace.suggested)
    assert.deepEqual(reopened.learning.traces.slice(0, 2), input.learning.traces.slice(0, 2))
  }
  assert.equal(events.applied.mock.callCount(), 3)
})

test('learning suggestions are count-bound and applying a trace publishes settings and acknowledgement together', async () => {
  const events = feedback()
  const session = createLibrarySession(fixture(), events)
  const { getCurrentState, applyTrace, ackTrace, removeTrace, clearTraces } = session.actions
  const suggestion = { suggested: .93, f1: .8, positivePairs: 3 }
  await addWords(session.actions, 49)
  assert.equal(session.getPendingSuggestion(), undefined)
  await addWords(session.actions, 1)
  const first = session.getPendingSuggestion()!
  assert.equal(first.request.words[0].text, 'able')
  await addWords(session.actions, 1)
  first.complete(suggestion)
  assert.equal(getCurrentState().learning.traces.length, 0)
  const latest = session.getPendingSuggestion()!
  latest.complete(suggestion)
  latest.complete(suggestion)
  assert.equal(session.getPendingSuggestion(), undefined)
  assert.equal(getCurrentState().learning.traces.length, 1)
  const [trace] = getCurrentState().learning.traces
  ackTrace(trace)
  assert.equal(getCurrentState().learning.traces[0].ack, true)
  applyTrace({ ...trace, id: 'missing' })
  applyTrace(getCurrentState().learning.traces[0])
  assert.equal(getCurrentState().settings.threshold, .93)
  assert.equal(getCurrentState().learning.traces[0].applied, true)
  assert.deepEqual(events.applied.mock.calls.map(c => c.arguments), [[.93]])
  removeTrace(getCurrentState().learning.traces[0])
  assert.equal(getCurrentState().learning.traces.length, 0)
  await addWords(session.actions, 49)
  session.getPendingSuggestion()!.complete(null)
  assert.equal(getCurrentState().learning.traces.length, 1)
  clearTraces()
  assert.equal(getCurrentState().learning.traces.length, 0)
})

test('a pending threshold suggestion follows its current sample without repeating after settlement', async () => {
  const session = createLibrarySession(fixture(), feedback())
  const { setThreshold, deleteManaged, recordAnswers, getCurrentState } = session.actions
  await addWords(session.actions, 50)
  const original = session.getPendingSuggestion()!
  assert.equal(original.request.threshold, .7)
  setThreshold(.71)
  assert.equal(original.fail(), false)
  const adjusted = session.getPendingSuggestion()!
  assert.equal(adjusted.request.threshold, .71)
  assert.equal(adjusted.request.words.length, 51)
  deleteManaged('word', 'a')
  adjusted.complete(null)
  assert.deepEqual(getCurrentState().learning.traces, [])
  const remaining = session.getPendingSuggestion()!
  assert.equal(remaining.request.words.length, 50)
  const [id] = Object.keys(getCurrentState().words)
  recordAnswers([{ wordId: id, correct: true }])
  assert.equal(session.getPendingSuggestion(), remaining)
  remaining.complete(null)
  assert.deepEqual(getCurrentState().learning.traces.map(t => [t.wordCount, t.previous]), [[50, .71]])
  setThreshold(.9)
  assert.equal(session.getPendingSuggestion(), undefined)
})

test('unrelated edits reuse a pending sample, while a phonetic change needs a fresh result', async () => {
  const session = createLibrarySession(fixture(), feedback())
  const { getCurrentState, dictionarySignal, replaceDefinition } = session.actions
  await addWords(session.actions, 50)
  const sample = session.getPendingSuggestion()!
  const originalWords = getCurrentState().words
  changeGloss(session.actions, '新的中文释义')
  assert.notEqual(getCurrentState().words, originalWords)
  assert.equal(session.getPendingSuggestion(), sample)
  const updated = getCurrentState().words.a
  replaceDefinition(updated, {
    text: updated.text, gloss: updated.gloss, phonetic: '/ˈeɪbəl/', meanings: [],
  }, dictionarySignal)
  const changed = session.getPendingSuggestion()!
  assert.notEqual(changed, sample)
  assert.equal(changed.request.words[0].phonetic, '/ˈeɪbəl/')
  sample.complete(null)
  assert.equal(getCurrentState().learning.traces.length, 0)
  changed.complete(null)
  assert.equal(getCurrentState().learning.traces.length, 1)
})

test('replacement serializes writes, rejects stale results and releases the lock after every exit', async () => {
  let confirm!: (result: typeof prepared) => void
  const pending = new Promise<typeof prepared>(resolve => { confirm = resolve })
  const recovery = {
    loadBeforeImport: async () => ({ mirror: JSON.stringify(emptyLibrary()), disk: null }),
    prepareBeforeImport: async () => pending,
    importFits: () => true,
  }
  const { actions } = createLibrarySession(fixture(), feedback(), recovery)
  const restore = { operation: 'restore' } as const
  const source = { operation: 'import', text: JSON.stringify(emptyLibrary()) } as const
  const operation = actions.replaceLibrary(source)
  assert.equal(await actions.replaceLibrary(restore), 'busy')
  actions.setThreshold(.8)
  confirm(prepared)
  assert.equal(await operation, 'stale')
  assert.equal(actions.getCurrentState().settings.threshold, .8)
  const edited = actions.getCurrentState()
  assert.equal(await actions.replaceLibrary({ operation: 'import', text: 'broken' }), 'invalid')
  recovery.importFits = () => false
  assert.equal(await actions.replaceLibrary(source), 'too-large')
  recovery.importFits = () => true
  recovery.prepareBeforeImport = async () => { throw new Error('No space') }
  assert.equal(await actions.replaceLibrary(restore), 'recovery-failed')
  assert.equal(actions.getCurrentState(), edited)
  recovery.prepareBeforeImport = prepareRecovery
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
  const draft = openManagementDraft(actions.getCurrentState(), { kind: 'shape', id: 'g' })
  actions.saveDraft({ ...draft, notes: 'later edit' })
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
    loadBeforeImport: async () => ({ mirror: JSON.stringify(emptyLibrary()), disk: null }),
    prepareBeforeImport: prepareRecovery,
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
  const { undo } = changeGloss(actions, '新释义')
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
    loadBeforeImport: async () => ({ mirror: JSON.stringify(stored), disk: null }),
    prepareBeforeImport: prepareRecovery,
    importFits: () => true,
  })
  const { getCurrentState, replaceLibrary, clearAll } = session.actions
  await addWords(session.actions, 100)
  const stale = session.getPendingSuggestion()!
  assert.equal(await replaceLibrary({ operation: 'restore' }), 'imported')
  assert.equal(session.getPendingSuggestion(), undefined)
  await addWords(session.actions, 1)
  const live = session.getPendingSuggestion()!
  stale.complete(null)
  assert.deepEqual(getCurrentState().learning.traces, [])
  live.complete(null)
  assert.equal(getCurrentState().learning.traces.length, 1)
  clearAll()
  await addWords(session.actions, 50)
  const failed = session.getPendingSuggestion()!
  assert.equal(failed.fail(), true)
  assert.equal(failed.fail(), false)
  failed.complete(null)
  assert.deepEqual(getCurrentState().learning.traces, [])
  await addWords(session.actions, 1)
  assert.equal(session.getPendingSuggestion(), undefined)
  await addWords(session.actions, 49)
  const disabled = session.getPendingSuggestion()!
  session.actions.setLearningEnabled(false)
  session.actions.setLearningEnabled(true)
  disabled.complete(null)
  assert.equal(session.getPendingSuggestion(), undefined)
  assert.deepEqual(getCurrentState().learning.traces, [])
})

test('an open draft blocks replacement even before publishing, independently of other drafts', async () => {
  const text = JSON.stringify(emptyLibrary())
  let finish!: (text: string) => void
  const prepareBeforeImport = mock.fn(prepareRecovery)
  const { actions } = createLibrarySession(fixture(), feedback(), {
    loadBeforeImport: async () => ({ mirror: await new Promise<string>(resolve => { finish = resolve }), disk: null }),
    prepareBeforeImport,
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
  assert.equal(prepareBeforeImport.mock.callCount(), 0)
  second()
  assert.equal(await actions.replaceLibrary({ operation: 'import', text }), 'imported')
  assert.equal(prepareBeforeImport.mock.callCount(), 1)
})

test('dictionary changes end only obsolete requests, identical edits keep the same scope', () => {
  const { actions } = createLibrarySession(fixture(), feedback())
  const { librarySignal, dictionarySignal } = actions
  const { undo } = changeGloss(actions, 'edited')
  actions.setThreshold(.8)
  const { key } = dictionarySettings(actions.getCurrentState().settings.dictProviders).rows[0]
  actions.changeDictionary({ type: 'toggle', key, enabled: true }, actions.dictionarySignal)
  assert.equal(actions.dictionarySignal, dictionarySignal)
  actions.changeDictionary({ type: 'toggle', key, enabled: false }, actions.dictionarySignal)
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

test('a note and a concurrent retry can be undone in reverse order without losing either change', () => {
  for (const retryFirst of [true, false]) {
    const { actions } = createLibrarySession(fixture(), feedback())
    const { dictionarySignal, getCurrentState, saveDraft, replaceDefinition } = actions
    const original = getCurrentState()
    const note = openManagementDraft(original, { kind: 'isolated', id: 'a' })
    note.edits.a = { usageNote: '手写笔记' }
    const save = () => saveDraft(note)
    const retry = () => replaceDefinition(original.words.a, {
      text: 'able', gloss: '有能力的', phonetic: '/new/', meanings: [{ pos: 'adj.', en: 'capable' }],
    }, dictionarySignal)
    const first = retryFirst ? retry() : save()
    const intermediate = getCurrentState().words.a
    const last = retryFirst ? save() : retry()
    assert.equal(getCurrentState().words.a.usageNote, '手写笔记')
    assert.equal(getCurrentState().words.a.gloss, '有能力的')
    assert.equal(last.undo(), 'restored')
    assert.deepEqual(getCurrentState().words.a, intermediate)
    assert.equal(first.undo(), 'restored')
    assert.deepEqual(getCurrentState().words.a, original.words.a)
  }
})

test('retry results require the dictionary that started the request even when word contents match', async () => {
  const source = fixture()
  const { actions } = createLibrarySession(source, feedback(), {
    loadBeforeImport: async () => ({ mirror: JSON.stringify(source), disk: null }),
    prepareBeforeImport: prepareRecovery,
    importFits: () => true,
  })
  const word = actions.getCurrentState().words.a
  const result = { text: 'able', gloss: '能', meanings: [] }
  const original = actions.dictionarySignal
  const { key } = dictionarySettings(actions.getCurrentState().settings.dictProviders).rows[0]
  actions.changeDictionary({ type: 'toggle', key, enabled: false }, actions.dictionarySignal)
  const replaced = actions.getCurrentState()
  assert.throws(() => actions.replaceDefinition(word, result, original), StaleDefinition)
  assert.equal(actions.getCurrentState(), replaced)
  const beforeRestore = actions.dictionarySignal
  assert.equal(await actions.replaceLibrary({ operation: 'restore' }), 'imported')
  const restored = actions.getCurrentState()
  for (const wrong of [original, beforeRestore, new AbortController().signal]) {
    assert.throws(() => actions.replaceDefinition(word, result, wrong), StaleDefinition)
    assert.equal(actions.getCurrentState(), restored)
  }
  const owner = actions.dictionarySignal
  actions.recordAnswers([{ wordId: word.id, correct: true }])
  actions.replaceDefinition(restored.words.a, result, owner)
  assert.equal(actions.getCurrentState().words.a.gloss, '能')
  assert.equal(actions.getCurrentState().stats.a.correct, 1)
})

test('one trace stays addressable across edits and additions even with repeated imported IDs', async () => {
  const initial = fixture()
  initial.learning.traces = [0.67, 0.89, 0.78].map(suggested => ({
    id: 'same', previous: 0.7, suggested, applied: false, ack: false,
    at: 1, f1: 1, wordCount: 50, groupCount: 20,
  }))
  const { actions } = createLibrarySession(initial, feedback())
  const { getCurrentState, applyTrace, ackTrace, removeTrace } = actions
  const [first, second, third] = getCurrentState().learning.traces
  const { undo } = changeGloss(actions, 'other')
  await addWords(actions, 1)
  assert.equal(undo(), 'restored')
  ackTrace(third)
  applyTrace(second)
  assert.equal(getCurrentState().settings.threshold, 0.89)
  const traces = getCurrentState().learning.traces
  assert.deepEqual(traces, [first, { ...second, applied: true, ack: true }, { ...third, ack: true }])
  removeTrace(traces[1])
  assert.deepEqual(getCurrentState().learning.traces, [first, traces[2]])
  assert.equal(getCurrentState().learning.addCount, 1)
})

test('a delayed dismissal cannot acknowledge an imported suggestion with the same ID', async () => {
  const initial = fixture()
  initial.learning.traces = [{
    id: 'same', previous: 0.7, suggested: 0.8, applied: false, ack: false,
    at: 1, f1: 1, wordCount: 50, groupCount: 20,
  }]
  const { actions, subscribe } = createLibrarySession(initial, feedback(), {
    loadBeforeImport: async () => ({ mirror: JSON.stringify(initial), disk: null }),
    prepareBeforeImport: prepareRecovery,
    importFits: () => true,
  })
  const [oldRow] = actions.getCurrentState().learning.traces
  assert.equal(await actions.replaceLibrary({ operation: 'restore' }), 'imported')
  const changed = mock.fn()
  subscribe(changed)
  const [row] = actions.getCurrentState().learning.traces
  actions.ackTrace(oldRow)
  actions.applyTrace(oldRow)
  actions.removeTrace(oldRow)
  assert.equal(changed.mock.callCount(), 0)
  assert.equal(actions.getCurrentState().learning.traces[0].ack, false)
  actions.ackTrace(row)
  actions.ackTrace(row)
  assert.equal(changed.mock.callCount(), 1)
  assert.equal(actions.getCurrentState().learning.traces[0].ack, true)
})

test('imports replace library rules but retain local services unless full migration is explicitly chosen', async () => {
  const local = fixture()
  local.settings.synonymApiKey = 'synthetic-home'
  local.settings.synonymMode = 'verified'
  const incoming = fixture()
  incoming.settings = { dictProviders: [{ id:'custom', label:'import', enabled:true, apiKey:'synthetic-source' }],
    threshold: .85, synonymApiKey:'synthetic-archive', synonymMode:'offline' }
  const text = JSON.stringify(incoming)
  const recovery = { loadBeforeImport: async () => ({ mirror: text, disk: null }), prepareBeforeImport: prepareRecovery, importFits: () => true }
  const { actions } = createLibrarySession(local, feedback(), recovery)
  const read = () => actions.getCurrentState().settings
  assert.equal(await actions.replaceLibrary({ operation:'import', text }), 'imported')
  assert.deepEqual(read(), { ...local.settings, threshold:.85 })
  const plain = JSON.stringify({ ...incoming, settings: { threshold:.7 } })
  assert.equal(await actions.replaceLibrary({ operation:'import', text:plain, includeServices:true }), 'imported')
  assert.deepEqual(read(), { ...local.settings, threshold:.7 })
  assert.equal(await actions.replaceLibrary({ operation:'import', text, includeServices:true }), 'imported')
  assert.deepEqual(read(), incoming.settings)
  actions.clearAll()
  assert.equal(await actions.replaceLibrary({ operation:'restore' }), 'imported')
  assert.deepEqual(read(), incoming.settings)
})
