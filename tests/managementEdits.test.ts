import assert from 'node:assert/strict'
import test from 'node:test'
import { emptyLibrary } from '../src/lib/libraryDefaults'
import { removeGroupMember } from '../src/lib/grouping'
import {
  DraftConflict, resolveDraftConflict, editableWord, editDraftWord, inspectManagementDraft, moveMember, openManagementDraft, refreshManagementDraft,
  removeDraftMember, restoreDraftMember, saveManagementEdits,
} from '../src/lib/managementEdits'

function fixture() {
  const state = emptyLibrary()
  for (const id of ['a', 'b', 'c', 'd']) {
    state.words[id] = { id, text: id, groupId: id, source: 'manual', meanings: [], gloss: '释义', addedAt: 1 }
    state.groups[id] = { id, manual: false, wordIds: [id], createdAt: 1 }
  }
  state.synonymSets.group = {
    id: 'group', name: '旧自动标题', nameSource: 'auto', notes: '既有笔记', wordIds: ['a', 'b', 'c'], createdAt: 1,
  }
  return state
}

const target = { kind: 'synonym', id: 'group' } as const

test('creation requires two members, while isolated word edits need only the anchor', () => {
  const state = fixture()
  const creation = { ...openManagementDraft(state, { kind: 'shape' }), ids: ['a'] }
  assert.equal(inspectManagementDraft(state, creation).incomplete, true)
  assert.throws(() => saveManagementEdits(state, creation), /两个单词/)
  const single = openManagementDraft(state, { kind: 'isolated', id: 'a' })
  assert.equal(inspectManagementDraft(state, single).single, true)
  const empty = { ...single, edits: { a: { ...editableWord(state.words.a), gloss: ' ' } } }
  assert.equal(inspectManagementDraft(state, empty).blankGloss, 'a')
  assert.throws(() => saveManagementEdits(state, empty), /释义不能为空/)
  assert.equal(state.words.a.gloss, '释义')
  delete state.words.a
  assert.throws(() => saveManagementEdits(state, single), /单词已不存在/)
})

test('only the picker may clear the last unsaved choice and neither view can remove the anchor', () => {
  const state = fixture()
  const creating = openManagementDraft(state, { kind: 'custom' })
  const isolated = openManagementDraft(state, { kind: 'isolated', id: 'a' })
  for (const [draft, ids, anchor, required, incomplete] of [
    [creating, [], undefined, undefined, true],
    [creating, ['a'], undefined, 'a', true],
    [creating, ['a', 'b'], undefined, undefined, false],
    [isolated, ['a'], 'a', 'a', false],
    [isolated, ['b', 'a'], 'a', 'a', false],
    [{ ...openManagementDraft(state, target), ownMembershipChange: true }, ['b'], undefined, 'b', false],
  ] as const) {
    const status = inspectManagementDraft(state, { ...draft, ids: [...ids] })
    assert.deepEqual([status.anchorId, status.requiredId, status.incomplete], [anchor, required, incomplete])
  }
})

test('every live word edit needs a gloss even after its membership is removed', () => {
  for (const operation of ['local', 'detach'] as const) {
    const state = fixture()
    const original = openManagementDraft(state, target)
    const id = operation === 'local' ? 'd' : 'b'
    const edit = { ...editableWord(state.words[id]), gloss: '  ', usageNote: 'pending' }
    const ids = operation === 'local' ? [...original.ids, id] : original.ids
    if (operation === 'detach') removeGroupMember(state, target, id)
    const draft = removeDraftMember({ ...original, ids, edits: { [id]: edit } }, id, operation)
    const before = structuredClone(state)
    assert.equal(inspectManagementDraft(state, draft).blankGloss, id)
    assert.throws(() => saveManagementEdits(state, draft), /释义不能为空/)
    assert.deepEqual(state, before)
    saveManagementEdits(state, { ...draft, edits: { [id]: { ...edit, gloss: ' corrected ' } } })
    assert.equal(state.words[id].gloss, 'corrected')
    assert.equal(state.words[id].usageNote, 'pending')
    assert.deepEqual(state.synonymSets.group.wordIds, draft.ids)
  }
})

test('detached words keep pending edits and ratings while deleted words receive neither', () => {
  const state = fixture()
  const opened = openManagementDraft(state, target)
  removeGroupMember(state, target, 'b')
  const draft = removeDraftMember(opened, 'b', 'detach')
  draft.edits = { b: { usageNote: '  备注  ' }, d: { gloss: '已删除' } }
  draft.mastery = { b: 3, d: 4 }
  delete state.words.d
  delete state.groups.d
  state.stats.b = { correct: 3, wrong: 2, level: 1 }
  saveManagementEdits(state, draft, 123)
  assert.deepEqual(state.synonymSets.group.wordIds, ['a', 'c'])
  assert.equal(state.words.b.usageNote, '备注')
  assert.equal(state.stats.b.correct, 3)
  assert.equal(state.stats.b.level, 3)
  assert.equal(state.stats.b.lastSeen, 123)
  assert.equal(Object.hasOwn(state.words, 'd'), false)
  assert.equal(Object.hasOwn(state.stats, 'd'), false)
})

test('visible edits take priority for corrections and missing words cannot block a save', () => {
  const state = fixture()
  const draft = openManagementDraft(state, target)
  const empty = (id: string) => ({ ...editableWord(state.words[id]), gloss: '' })
  draft.edits = { d: empty('d'), b: empty('b'), a: empty('a') }
  assert.equal(inspectManagementDraft(state, draft).blankGloss, 'a')
  delete state.words.d
  delete state.groups.d
  draft.edits = { d: draft.edits.d }
  assert.equal(inspectManagementDraft(state, draft).blankGloss, undefined)
  saveManagementEdits(state, draft)
  assert.equal(state.words.d, undefined)
})

test('local changes do not advance the baseline, but persisted detachments do', () => {
  const state = fixture()
  const original = openManagementDraft(state, target)
  const dirty = (draft: typeof original) => inspectManagementDraft(state, draft).dirty
  assert.equal(dirty(original), false)
  const added = { ...original, ids: [...original.ids, 'd'] }
  assert.equal(dirty(added), true)
  const local = removeDraftMember(added, 'd', 'local')
  assert.equal(dirty(local), false)
  assert.equal(dirty(restoreDraftMember(local, 'd', 3)), true)

  const detached = removeDraftMember(original, 'b', 'detach')
  assert.equal(dirty(detached), false)
  const restored = restoreDraftMember(detached, 'b', 1)
  assert.equal(dirty(restored), false)
  const reordered = restoreDraftMember(detached, 'b', 0)
  assert.equal(dirty(reordered), true)
  assert.deepEqual(original.ids, ['a', 'b', 'c'])
  assert.deepEqual(reordered.ids, ['b', 'a', 'c'])
})

test('a pending note or gloss never replaces untouched live definition fields', () => {
  const state = fixture()
  const original = openManagementDraft(state, target)
  const notes = editDraftWord(original, state.words.a, () => ({ usageNote: ' 我的笔记 ' }))
  const draft = editDraftWord(notes, state.words.b, () => ({ gloss: '手工释义' }))
  assert.deepEqual(draft.edits, { a: { usageNote: ' 我的笔记 ' }, b: { gloss: '手工释义' } })
  assert.deepEqual(original.edits, {})
  assert.equal(editDraftWord(draft, state.words.a, () => undefined), draft)
  for (const id of ['a', 'b']) {
    Object.assign(state.words[id], {
      gloss: '词典更新', phonetic: '/new/', meanings: [{ pos: 'n.', en: 'new definition' }],
    })
  }
  assert.equal(editableWord(state.words.a, draft.edits.a).gloss, '词典更新')
  assert.equal(editableWord(state.words.b, draft.edits.b).gloss, '手工释义')
  saveManagementEdits(state, draft)
  assert.equal(state.words.a.usageNote, '我的笔记')
  assert.equal(state.words.a.gloss, '词典更新')
  assert.equal(state.words.b.gloss, '手工释义')
  for (const id of ['a', 'b']) {
    assert.equal(state.words[id].phonetic, '/new/')
    assert.deepEqual(state.words[id].meanings, [{ pos: 'n.', en: 'new definition' }])
    assert.equal(Object.hasOwn(state.words[id], 'example'), false)
  }
})

test('saving a word does not reapply group fields that were undone while the editor was open', () => {
  const state = fixture()
  const group = state.synonymSets.group
  group.nameSource = 'manual'
  group.name = '临时组名'
  const open = openManagementDraft(state, target)
  const draft = editDraftWord(open, state.words.a, () => ({ usageNote: '新笔记' }))
  group.name = '恢复的组名'
  group.notes = '恢复的笔记'
  group.wordIds = ['c', 'd', 'a']
  const pristine = refreshManagementDraft(state, open)
  assert.equal(inspectManagementDraft(state, pristine).dirty, false)
  assert.equal(refreshManagementDraft(state, pristine), pristine)
  assert.deepEqual(pristine.ids, group.wordIds)
  assert.notEqual(pristine.ids, group.wordIds)
  assert.deepEqual(draft.ids, ['a', 'b', 'c'])
  saveManagementEdits(state, draft)
  assert.deepEqual(JSON.parse(JSON.stringify(state.synonymSets.group)), group)
  assert.equal(state.words.a.usageNote, '新笔记')
})

test('locally edited fields and member order stay independent of other restored fields', () => {
  const state = fixture()
  const open = openManagementDraft(state, target)
  const group = state.synonymSets.group
  group.name = '恢复的组名'
  group.nameSource = 'manual'
  group.notes = '恢复的笔记'
  group.wordIds = ['c', 'b', 'a']
  const proposed = refreshManagementDraft(state, { ...open, notes: '自己的笔记', ids: ['a', 'c', 'b'] })
  const problem = conflictWith(state, proposed)
  assert.equal(problem.kind, 'members')
  const latest = resolveDraftConflict(proposed, problem, 'saved')
  assert.deepEqual(latest.ids, group.wordIds)
  assert.equal(latest.notes, '自己的笔记')
  saveManagementEdits(state, resolveDraftConflict(proposed, problem, 'mine'))
  assert.equal(state.synonymSets.group.name, '恢复的组名')
  assert.equal(state.synonymSets.group.notes, '自己的笔记')
  assert.deepEqual(state.synonymSets.group.wordIds, ['a', 'c', 'b'])
})

test('only the current editor’s membership changes allow a missing source to be rebuilt', () => {
  const state = fixture()
  const original = openManagementDraft(state, target)
  delete state.synonymSets.group
  assert.equal(inspectManagementDraft(state, original).sourceMissing, true)
  assert.throws(() => saveManagementEdits(state, original), /关系已不存在/)
  const reduced = removeDraftMember(removeDraftMember(original, 'a', 'detach'), 'c', 'detach')
  assert.equal(inspectManagementDraft(state, reduced).single, true)
  saveManagementEdits(state, reduced)
  assert.deepEqual(state.synonymSets, {})
  saveManagementEdits(state, { ...reduced, ids: ['b', 'd'], name: '新组' })
  assert.deepEqual(Object.values(state.synonymSets).map(group => group.wordIds), [['b', 'd']])
})

test('deletions clear member fields and ratings, and unchanged automatic titles keep their provenance', () => {
  const state = fixture()
  const original = openManagementDraft(state, target)
  const edited = { ...original, edits: { c: editableWord(state.words.c) }, mastery: { c: 3 } }
  assert.equal(refreshManagementDraft(state, edited), edited)
  const removed = removeDraftMember(edited, 'c', 'delete')
  assert.deepEqual(removed.edits, {})
  assert.deepEqual(removed.mastery, {})
  const live = { ...state.words }
  delete live.c
  const pruned = refreshManagementDraft({ ...state, words: live }, edited)
  assert.deepEqual(pruned.ids, ['a', 'b'])
  assert.deepEqual(pruned.edits, {})
  assert.deepEqual(pruned.mastery, {})
  saveManagementEdits(state, { ...original, notes: '新笔记' })
  assert.equal(state.synonymSets.group.nameSource, 'auto')
  assert.equal(state.synonymSets.group.notes, '新笔记')
})

test('row-relative moves agree in both directions and ignore a vanished target', () => {
  const ids = ['a', 'b', 'c', 'd']
  assert.deepEqual(moveMember(ids, 'a', 'c', false), ['b', 'a', 'c', 'd'])
  assert.deepEqual(moveMember(ids, 'a', 'c', true), ['b', 'c', 'a', 'd'])
  assert.deepEqual(moveMember(ids, 'd', 'b', true), ['a', 'b', 'd', 'c'])
  assert.deepEqual(moveMember(ids, 'd', 'a', false), ['d', 'a', 'b', 'c'])
  assert.equal(moveMember(ids, 'c', 'c', false), ids)
  assert.equal(moveMember(ids, 'c', 'b', true), ids)
  assert.equal(moveMember(ids, 'b', 'missing', true), ids)
  assert.equal(moveMember(ids, 'missing', 'c', false), ids)
  assert.deepEqual(ids, ['a', 'b', 'c', 'd'])
})

test('meaning removal leaves no draft slots or shared definition objects in the saved library', () => {
  const state = fixture()
  const original = openManagementDraft(state, { kind: 'isolated', id: 'a' })
  const meaning = { pos: 'n.', en: 'first', zh: '第一' }
  const edit = { ...editableWord(state.words.a), meanings: [null, meaning, null, { pos: 'n.', en: 'second' }] }
  saveManagementEdits(state, { ...original, edits: { a: edit } })
  assert.deepEqual(state.words.a.meanings, [meaning, { pos: 'n.', en: 'second' }])
  meaning.en = 'only the draft changed'
  assert.equal(state.words.a.meanings[0].en, 'first')
  saveManagementEdits(state, { ...original, edits: { a: { ...edit, meanings: [null] } } })
  assert.deepEqual(state.words.a.meanings, [])
})

test('multiple detachments recover the baseline independently of the order of undo', () => {
  const state = fixture()
  const initial = openManagementDraft(state, target)
  const twice = removeDraftMember(removeDraftMember(initial, 'b', 'detach'), 'a', 'detach')
  assert.deepEqual(twice.baselineIds, ['c'])
  assert.equal(inspectManagementDraft(state, twice).dirty, false)

  const reverse = restoreDraftMember(restoreDraftMember(twice, 'a', 0), 'b', 1)
  assert.deepEqual(reverse.ids, initial.ids)
  assert.deepEqual(reverse.baselineIds, initial.ids)
  assert.equal(inspectManagementDraft(state, reverse).dirty, false)

  // A later local ordering decision must remain visible to the discard check.
  const first = restoreDraftMember(twice, 'b', 1)
  assert.deepEqual(first.ids, ['c', 'b'])
  assert.deepEqual(first.baselineIds, ['b', 'c'])
  const inOrder = restoreDraftMember(first, 'a', 0)
  assert.deepEqual(inOrder.ids, ['a', 'c', 'b'])
  assert.deepEqual(inOrder.baselineIds, initial.ids)
  assert.equal(inspectManagementDraft(state, inOrder).dirty, true)
  assert.deepEqual(restoreDraftMember(inOrder, 'b', 1), inOrder)
})

test('parallel edits to two different meanings require a list decision before publishing any changes', () => {
  const state = fixture()
  const original = [{ pos:'n.', en:'one' }, { pos:'n.', en:'two' }]
  state.words.a.meanings = original
  const start = openManagementDraft(state, target)
  const draft = editDraftWord(start, state.words.a, () => ({
    meanings: [{ pos:'n.', en:'mine' }, original[1]], example:'same draft',
  }))
  state.words.a.meanings = [original[0], {pos:'n.', en:'later'}]
  const before = structuredClone(state)
  assert.throws(() => saveManagementEdits(state, draft), /释义/)
  assert.deepEqual(state, before)
})

function conflictWith(state: ReturnType<typeof fixture>, draft: ReturnType<typeof openManagementDraft>) {
  try { saveManagementEdits(state, draft) }
  catch (error) {
    assert.ok(error instanceof DraftConflict)
    return error.change
  }
  assert.fail('Expected a conflict before saving')
}

test('a decision applies only to the displayed list and never silently overwrites a later change', () => {
  const state = fixture()
  const start = openManagementDraft(state, target)
  const mine = [{ pos:'n.', en:'mine' }]
  const draft = editDraftWord(start, state.words.a, () => ({ meanings: mine, example: 'keep' }))
  state.words.a.meanings = [{ pos:'n.', en:'theirs' }]
  const first = conflictWith(state, draft)
  assert.equal(first.kind, 'meanings')
  const keep = resolveDraftConflict(draft, first, 'mine')
  state.words.a.meanings = [{ pos:'n.', en:'another update' }]
  const second = conflictWith(state, keep)
  const saved = resolveDraftConflict(keep, second, 'saved')
  saveManagementEdits(state, saved)
  assert.equal(state.words.a.example, 'keep')
  assert.equal(state.words.a.meanings[0].en, 'another update')
  saveManagementEdits(state, resolveDraftConflict(keep, second, 'mine'))
  assert.deepEqual(state.words.a.meanings, mine)
})

test('returning to the original meanings keeps a live edit, and equivalent external edits need no decision', () => {
  const state = fixture()
  const start = openManagementDraft(state, target)
  const mine = [{ pos:'v.', en:'change' }]
  const draft = editDraftWord(start, state.words.a, () => ({ meanings: mine }))
  const undone = editDraftWord(draft, state.words.a, () => ({ meanings: [null] }))
  state.words.a.meanings = structuredClone(mine)
  saveManagementEdits(state, undone)
  assert.deepEqual(state.words.a.meanings, mine)
  saveManagementEdits(state, draft)
  assert.deepEqual(state.words.a.meanings, mine)
})

test('conflicting addition and reordering can be rechecked without losing independent draft fields', () => {
  const state = fixture()
  const draft = { ...openManagementDraft(state, target), ids: ['b', 'a', 'c'], notes: 'keep' }
  state.synonymSets.group.wordIds.push('d')
  const one = conflictWith(state, draft)
  const revised = resolveDraftConflict(draft, one, 'mine')
  state.synonymSets.group.wordIds.reverse()
  const two = conflictWith(state, revised)
  saveManagementEdits(state, resolveDraftConflict(revised, two, 'saved'))
  assert.deepEqual(state.synonymSets.group.wordIds, ['d', 'c', 'b', 'a'])
  assert.equal(state.synonymSets.group.notes, 'keep')
})

test('a previous persisted detachment cannot hide a later change to untouched membership', () => {
  const state = fixture()
  const opened = openManagementDraft(state, target)
  removeGroupMember(state, target, 'b')
  const detached = removeDraftMember(opened, 'b', 'detach')
  const group = state.synonymSets.group
  const pending = { ...detached, notes: 'keep' }
  assert.equal(refreshManagementDraft(state, pending), pending)
  group.wordIds = ['d', 'c', 'a']
  const refreshed = refreshManagementDraft(state, pending)
  assert.deepEqual(refreshed.ids, group.wordIds)
  assert.deepEqual(refreshed.baselineIds, group.wordIds)
  // Also recheck when the live change reaches the transaction before a render.
  saveManagementEdits(state, pending)
  assert.deepEqual(state.synonymSets.group.wordIds, ['d', 'c', 'a'])
  assert.equal(state.synonymSets.group.notes, 'keep')
})

test('a local reorder after detachment still conflicts and accepting saved follows later undo', () => {
  const state = fixture()
  const opened = openManagementDraft(state, target)
  removeGroupMember(state, target, 'b')
  const detached = removeDraftMember(opened, 'b', 'detach')
  const pending = { ...detached, ids: ['c', 'a'], notes: 'keep' }
  state.synonymSets.group.wordIds = ['a', 'c', 'd']
  const change = conflictWith(state, pending)
  const saved = resolveDraftConflict(pending, change, 'saved')
  state.synonymSets.group.wordIds = ['a', 'c']
  saveManagementEdits(state, saved)
  assert.deepEqual(state.synonymSets.group.wordIds, ['a', 'c'])
  assert.equal(state.synonymSets.group.notes, 'keep')
})
