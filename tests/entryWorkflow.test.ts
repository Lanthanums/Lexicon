import { dictionarySettings } from '../src/lib/dictionaryProviders'
import assert from 'node:assert/strict'
import test, { mock } from 'node:test'
import { saveEntryBatch, type EntryOptions } from '../src/lib/batchEntry'
import { editableWord, openManagementDraft } from '../src/lib/managementEdits'
import type { EntryBatch } from '../src/lib/entryLookup'
import { copyLibrary, emptyLibrary } from '../src/lib/libraryDefaults'
import { createEntryEvidence } from '../src/platform/synonyms'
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
  const { actions, subscribe } = createLibrarySession(state, { undone: mock.fn(), undoFailed: mock.fn(), applied: mock.fn() })
  const controller = new AbortController()
  const options: EntryOptions = {
    signal: controller.signal,
    evidence: { lookup: async () => [], verify: async () => new Set() },
    planning: () => () => {},
    review: async () => assert.fail('unexpected review'),
  }
  const published = mock.fn()
  subscribe(published)
  return { options, actions, controller, published, subscribe }
}

test('the final report counts same-batch shape joins and overlapping senses once per word', async () => {
  const { options, actions, published } = fixture('shore', 'lender')
  options.evidence.lookup = async text => text !== 'bank' ? [] : ['shore', 'lender'].map(term =>
    ({ id: term, pos: 'noun', definition: term, terms: ['bank', term] }))
  const submitted = batch('effluent', 'affluent', 'bank', 'shore', 'instrument')
  const result = await actions.saveEntryBatch(submitted, options)
  assert.equal(published.mock.callCount(), 1)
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

test('the final report reads only joined groups, in library order, after a replay', async () => {
  const { actions, options } = fixture('shore', 'river', 'lender', 'deposit', 'snow', 'rain')
  let current = copyLibrary(actions.getCurrentState())
  const members = [['shore', 'river'], ['snow', 'rain'], ['lender', 'deposit']]
  for (const [index, wordIds] of members.entries()) {
    const id = 'group' + index
    current.synonymSets[id] = { id, name: id, notes: '', wordIds, createdAt: index }
  }
  options.evidence.lookup = async () => {
    current = { ...current, activity: { earlier: { added: 0, reviewed: 1 } } }
    return [members[2], members[0]].map(terms => ({
      id: terms[0], pos: 'noun', definition: terms[0], terms: ['bank', ...terms],
    }))
  }
  let unrelatedReads = 0
  const result = await saveEntryBatch(batch('bank'), {
    ...options,
    getCurrentState: () => current,
    commit: draft => {
      const { group1 } = draft.synonymSets
      draft.synonymSets.group0.name = 'published'
      current = { ...draft, synonymSets: {
        ...draft.synonymSets,
        get group1() { unrelatedReads++; return group1 },
      } }
      return current
    },
  })
  assert.equal(current.activity.earlier.reviewed, 1)
  assert.deepEqual(result?.single?.groups, ['published', 'group2'])
  assert.equal(unrelatedReads, 0)
})

test('the report follows groups changed synchronously by a publication listener', async () => {
  for (const remove of [true, false]) {
    const { actions, options, subscribe } = fixture('shore')
    if (remove) options.evidence.lookup = async () => [
      { id: 's', pos: 'noun', definition: 'bank', terms: ['bank', 'shore'] },
    ]
    const unsubscribe = subscribe(() => {
      unsubscribe()
      if (remove) actions.removeGroupMember({ kind: 'synonym', id: 'near-new-bank' }, 'new-bank')
      else actions.mergeGroups({ ref: { kind: 'isolated', id: 'new-bank' } }, { kind: 'isolated', id: 'shore' }, 'synonym')
    })
    const result = await actions.saveEntryBatch(batch('bank'), options)
    assert.equal(result?.synonymGroups, remove ? 0 : 1)
    assert.equal(result?.isolated, remove ? 1 : 0)
    assert.deepEqual(result?.single?.groups, remove ? [] : ['释义'])
  }
})

test('a standalone entry cannot take the ID of an imported shape, even when replayed after a review', async () => {
  const occupied = 'single-new-bank'
  const { options, actions } = fixture(occupied, occupied + '-2', 'shore')
  const before = actions.getCurrentState()
  options.evidence.lookup = async () => {
    actions.recordAnswers([{ wordId: 'shore', correct: true }])
    return []
  }
  const result = await actions.saveEntryBatch(batch('bank'), options)
  const saved = actions.getCurrentState()
  assert.equal(result?.isolated, 1)
  assert.equal(saved.words['new-bank'].groupId, occupied + '-3')
  assert.deepEqual(saved.groups[occupied].wordIds, before.groups[occupied].wordIds)
  assert.deepEqual(saved.groups[occupied + '-2'].wordIds, [occupied + '-2'])
  assert.equal(saved.stats.shore.correct, 1)
})

test('a reused word ID cannot overwrite another spelling or commit the rest of the batch', async () => {
  const { actions, options, published } = fixture('shore')
  const before = actions.getCurrentState()
  const entries = batch('teller', 'bank')
  entries.items[1].id = 'shore'
  await assert.rejects(actions.saveEntryBatch(entries, options), /词库已发生变化/)
  assert.equal(actions.getCurrentState(), before)
  assert.equal(published.mock.callCount(), 0)
})

test('committing an entry takes a private copy of its lookup meanings', async () => {
  const { options, actions } = fixture()
  const submitted = batch('able')
  const meanings = [{ pos: 'adj', en: 'capable' }]
  submitted.items[0].input!.meanings = meanings
  await actions.saveEntryBatch(submitted, options)
  meanings[0].en = 'outside'
  assert.equal(actions.getCurrentState().words['new-able'].meanings[0].en, 'capable')
})

test('a stable batch prepares one full draft and keeps its input snapshot immutable', async t => {
  const { options, actions } = fixture('shore')
  const before = actions.getCurrentState()
  const copies = t.mock.method(globalThis, 'structuredClone', globalThis.structuredClone)
  await actions.saveEntryBatch(batch('bank', 'teller'), options)
  assert.equal(copies.mock.calls.filter(call => call.arguments[0] === before).length, 1)
  assert.deepEqual(Object.keys(before.words), ['shore'])
  assert.equal(before.learning.addCount, 0)
  assert.equal(Object.isFrozen(actions.getCurrentState().words['new-bank']), true)
})

test('review progress and a change of learning mode survive an in-flight insertion', async t => {
  t.mock.method(Date, 'now', () => new Date(2026, 11, 19, 12).getTime())
  const { options, actions, published } = fixture('shore')
  const lookup = mock.fn(async () => {
    actions.recordAnswers([{ wordId: 'shore', correct: true }])
    actions.setLearningEnabled(false)
    return []
  })
  options.evidence.lookup = lookup
  const submitted = batch('bank')
  const result = await actions.saveEntryBatch(submitted, options)
  assert.equal(lookup.mock.callCount(), 1)
  assert.equal(published.mock.callCount(), 3)
  assert.equal(result?.added, 1)
  const state = actions.getCurrentState()
  assert.equal(state.stats.shore.correct, 1)
  assert.deepEqual(state.activity[submitted.date], { added: 1, reviewed: 1 })
  assert.equal(state.learning.enabled, false)
  assert.equal(state.learning.addCount, 0)
})

test('duplicates and skipped definitions need neither a writable library nor a plan', async t => {
  const { options, actions, published } = fixture('shore', 'bank')
  const submitted = batch('bank', 'absent', 'shore')
  delete submitted.items[1].input
  options.review = async task => {
    assert.equal(task.kind, 'gloss')
    return { kind: 'gloss', values: {} }
  }
  options.planning = () => assert.fail('there is nothing to group')
  const before = actions.getCurrentState()
  const copies = t.mock.method(globalThis, 'structuredClone', globalThis.structuredClone)
  const result = await actions.saveEntryBatch(submitted, options)
  assert.equal(result?.target, 'bank')
  assert.equal(result?.duplicates, 2)
  assert.deepEqual(result?.missing, ['absent'])
  assert.equal(copies.mock.callCount(), 0)
  assert.equal(published.mock.callCount(), 0)
  assert.equal(actions.getCurrentState(), before)
})

test('a settings-only replan discards the index of staged words', async () => {
  const { options, actions } = fixture()
  const originalWords = actions.getCurrentState().words
  const lookups: string[] = []
  options.evidence.lookup = async text => {
    lookups.push(text)
    if (lookups.length === 2) {
      actions.setThreshold(.77)
      assert.equal(actions.getCurrentState().words, originalWords)
    }
    return []
  }
  const result = await actions.saveEntryBatch(batch('bank', 'rose'), options)
  assert.deepEqual(lookups, ['bank', 'rose', 'bank', 'rose'])
  assert.equal(result?.added, 2)
  assert.equal(result?.duplicates, 0)
  assert.equal(actions.getCurrentState().settings.threshold, .77)
})

test('a review is reused only while the visible group membership and definitions still match', async () => {
  const { options, actions } = fixture('dare', 'care')
  const decisions: [boolean, string][] = []
  options.review = async task => {
    assert.ok(task.kind === 'shape')
    assert.ok(!('draft' in task))
    assert.ok(decisions.length < 2, 'an unchanged choice must not trigger another edit and replan')
    decisions.push([task.changed, task.options[0].members[0].gloss])
    if (!task.changed) {
      const word = actions.getCurrentState().words.dare
      actions.replaceDefinition(word, { text: word.text, gloss: '敢于', meanings: [] }, actions.dictionarySignal)
    } else {
      const state = actions.getCurrentState()
      actions.saveDraft({
        ...openManagementDraft(state, { kind: 'isolated', id: 'care' }),
        edits: { care: { ...editableWord(state.words.care), example: 'Take care.' } },
      })
    }
    return { kind: 'group', id: task.changed ? 'care' : 'dare' }
  }
  const result = await actions.saveEntryBatch(batch('fare'), options)
  assert.deepEqual(decisions, [[false, '释义'], [true, '敢于']])
  assert.equal(result?.shapes, 1)
  assert.equal(actions.getCurrentState().words['new-fare'].groupId, 'care')
  assert.equal(actions.getCurrentState().words.care.example, 'Take care.')
})

test('an explicit standalone answer survives replanning and protects only the chosen word', async () => {
  const { options, actions } = fixture('dare', 'care')
  const questions: string[] = []
  options.review = async task => {
    assert.ok(task.kind === 'shape')
    questions.push(task.input.text)
    if (questions.length === 1) actions.setThreshold(.72)
    return { kind: 'group', id: '' }
  }
  const result = await actions.saveEntryBatch(batch('fare', 'fares', 'fared'), options)
  assert.deepEqual(questions, ['fare'])
  assert.equal(result?.isolated, 1)
  assert.equal(result?.shapes, 2)
  const { words } = actions.getCurrentState()
  assert.notEqual(words['new-fare'].groupId, words['new-fares'].groupId)
  assert.equal(words['new-fares'].groupId, words['new-fared'].groupId)
})

test('a changed candidate list must be confirmed even when only one group remains', async () => {
  const { options, actions } = fixture('dare', 'care')
  const decisions: [boolean, string[]][] = []
  options.review = async task => {
    assert.ok(task.kind === 'shape')
    decisions.push([task.changed, task.options.map(option => option.id)])
    if (!task.changed) actions.deleteManaged('word', 'dare')
    return { kind: 'group', id: task.changed ? '' : 'dare' }
  }
  const result = await actions.saveEntryBatch(batch('fare'), options)
  assert.deepEqual(decisions, [[false, ['dare', 'care']], [true, ['care']]])
  assert.equal(result?.isolated, 1)
  assert.deepEqual(actions.getCurrentState().groups.care.wordIds, ['care'])
})

test('the final shape decision and publication finish in the same turn', async () => {
  const { options, actions, published } = fixture('dare', 'care')
  const events: string[] = []
  options.review = task => {
    assert.equal(task.kind, 'shape')
    const answer = Promise.resolve({ kind: 'group', id: 'care' } as const)
    void answer.then(() => {
      events.push('decided')
      queueMicrotask(() => events.push(published.mock.callCount() ? 'published' : 'pending'))
    })
    return answer
  }
  const result = await actions.saveEntryBatch(batch('fare'), options)
  assert.deepEqual(events, ['decided', 'published'])
  assert.equal(result?.shapes, 1)
  assert.equal(actions.getCurrentState().words['new-fare'].groupId, 'care')
})

test('a concurrent insertion becomes a duplicate and preserves the other writer’s definition', async () => {
  const { options, actions, published } = fixture()
  const otherWriter = { ...options, evidence: { ...options.evidence } }
  options.evidence.lookup = async () => {
    const other = batch('rose')
    other.items[0].id = 'old'
    other.items[0].input!.gloss = '玫瑰'
    await actions.saveEntryBatch(other, otherWriter)
    return []
  }
  const result = await actions.saveEntryBatch(batch('rose'), options)
  assert.equal(published.mock.callCount(), 1) // Only the concurrent writer published.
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
  await assert.rejects(actions.saveEntryBatch(submitted, options), { name: 'AbortError' })
  assert.deepEqual(submitted, before)
  assert.deepEqual(Object.keys(actions.getCurrentState().words), ['dare', 'care'])
  const fresh = fixture()
  fresh.options.review = async () => ({ kind: 'gloss', values: { 'new-rose': ' 玫瑰 ' } })
  fresh.options.evidence.lookup = async () => { throw new Error('offline source unavailable') }
  const result = await fresh.actions.saveEntryBatch(submitted, fresh.options)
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
  const result = await actions.saveEntryBatch(batch('calm', 'peaceful', 'tranquil'), options)
  assert.equal(result?.synonymGroups, 1)
  assert.equal(result?.synonymWords, 3)
  assert.equal(result?.isolated, 0)
  assert.deepEqual(Object.values(actions.getCurrentState().synonymSets).map(group => group.wordIds),
    [['new-calm', 'new-peaceful', 'new-tranquil']])
})

test('the session cancels outstanding entry decisions on replacement or provider removal without a UI listener', async () => {
  for (const reason of ['reset', 'provider']) {
    const { actions, options, published } = fixture('dare', 'care')
    const task = mock.fn(async () => {
      if (reason === 'reset') actions.clearAll()
      else {
        const { key } = dictionarySettings(actions.getCurrentState().settings.dictProviders).rows[0]
        actions.changeDictionary({ type: 'remove', key }, actions.dictionarySignal)
      }
      return { kind: 'group', id: 'dare' } as const
    })
    await assert.rejects(actions.saveEntryBatch(batch('fare'), { ...options, review: task }), { name: 'AbortError' })
    assert.equal(task.mock.callCount(), 1)
    assert.equal(published.mock.callCount(), 1)
    assert.ok(!actions.getCurrentState().words['new-fare'])
    assert.equal(options.signal.aborted, false)
  }
})

test('replanning after a verification key change cannot reuse evidence from the previous service configuration', async () => {
  const { actions, options } = fixture('calm')
  actions.setSynonymMode('verified')
  actions.setSynonymApiKey('synthetic-first')
  const dictionary = actions.dictionarySignal
  const calls: boolean[] = []
  options.evidence = createEntryEvidence(() => actions.getCurrentState().settings, options.signal, async input => {
    const target = new URL(new URL(String(input), 'https://app.invalid').searchParams.get('url')!)
    const first = target.searchParams.get('key') === 'synthetic-first'
    calls.push(first)
    if (calls.length === 1) actions.setSynonymApiKey('synthetic-next')
    return Response.json(first ? [{ word: 'calm' }] : [])
  })
  options.evidence.lookup = async () => [{ id: 'test', pos: 'a', definition: 'quiet', terms: ['serene', 'calm'] }]
  const result = await actions.saveEntryBatch(batch('serene'), options)
  assert.deepEqual(calls, [true, false])
  assert.equal(result?.added, 1)
  assert.equal(result?.synonymGroups, 0)
  assert.deepEqual(actions.getCurrentState().synonymSets, {})
  assert.equal(actions.dictionarySignal, dictionary)
})
