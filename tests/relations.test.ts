import { applyClusters, deleteManagedItem, editLibrary, finalizeLibraryDraft, inspectClusters, matchesPreview, reclusterRequest } from '../src/lib/libraryEdits'
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {archiveDissolvedRelations,repairRelations} from '../src/lib/relations'
import {deriveManagementView,managementWords} from '../src/lib/managementView'
import {decodeLibrary, normalizeState, validateLibraryTables} from '../src/lib/state'
import type {LibraryState} from '../src/types/index'
const fixture=():LibraryState=>({words:{a:{id:'a',text:'calm',gloss:'平静',meanings:[],groupId:'g',addedAt:1,source:'manual'},b:{id:'b',text:'balm',gloss:'膏',meanings:[],groupId:'g',addedAt:2,source:'manual'},c:{id:'c',text:'serene',gloss:'宁静',meanings:[],groupId:'c',addedAt:3,source:'manual'}},groups:{g:{id:'g',wordIds:['a','b'],manual:true,createdAt:1},c:{id:'c',wordIds:['c'],kind:'single',manual:false,createdAt:3}},synonymSets:{s:{id:'s',name:'平静',notes:'原始笔记',wordIds:['a','c'],createdAt:1}},stats:{},settings:{threshold:.7,dictProviders:[]},learning:{enabled:false,addCount:0,traces:[]},activity:{}})
test('dual membership is one shape and one synonym; list deduplicates and synonyms are not isolated',()=>{
 const state=repairRelations(fixture()), view=deriveManagementView(state)
 assert.deepEqual(view.relations.a.map(link => [link.kind, link.id]), [['shape', 'g'], ['synonym', 's']])
 assert.deepEqual(view.relations.c.map(link => link.kind), ['synonym'])
 assert.equal(managementWords(view,'az').length,3)
})
test('overlapping groups and historical archives survive opening older snapshots and exporting again',()=>{
 const state=fixture();state.synonymSets.second={id:'second',name:'another',notes:'keep',wordIds:['a','b'],createdAt:2}
 state.relationArchive=[{id:'historical',name:'归档',notes:'旧笔记',wordIds:['a','b'],createdAt:1}]
 const migrated=normalizeState(JSON.parse(JSON.stringify(state)))
 assert.deepEqual(migrated.synonymSets,state.synonymSets)
 assert.deepEqual(migrated.relationArchive,state.relationArchive)
 assert.deepEqual(deriveManagementView(migrated).relations.a.filter(link => link.kind === 'synonym').map(link => link.id),['s','second'])
 assert.deepEqual(normalizeState(JSON.parse(JSON.stringify(migrated))),migrated)
})
test('undo restores deleted relations and preserves unrelated later additions; rejects conflicting later edits',()=>{
 const before=repairRelations(fixture())
 const {after, undo}=editLibrary(before, draft => deleteManagedItem(draft, 'word', 'a'))
 const current=structuredClone(after)
 current.words.z={...before.words.a,id:'z',text:'zebra',groupId:'z'};current.groups.z={id:'z',wordIds:['z'],manual:false,createdAt:5}
 const restored=undo(current).state
 assert.ok(restored.words.z);assert.deepEqual(restored.synonymSets.s,before.synonymSets.s)
 current.words.a={...before.words.a,gloss:'later recreation'};assert.throws(()=>undo(current),/发生其他更改/)
})

test('conflicting deletion undo can recover the word independently without replacing later relationships',()=>{
 const before=fixture();before.stats.a={level:3,correct:8,wrong:1}
 const {after, undo}=editLibrary(before, draft => deleteManagedItem(draft, 'word', 'a'), { recoverWordId: 'a' })
 const current=structuredClone(after)
 current.groups.g.wordIds=['b','c'];delete current.groups.c;current.words.c.groupId='g';current.synonymSets={}
 const {state:recovered, recovered:independent}=undo(current)
 assert.equal(independent,true)
 assert.deepEqual(recovered.groups.g.wordIds,['b','c']);assert.deepEqual(recovered.stats.a,before.stats.a)
 assert.equal(recovered.words.a.gloss,'平静');assert.equal(deriveManagementView(recovered).relations.a.length,0)
 assert.throws(()=>undo(recovered), /已恢复/)
})

test('undo cannot resurrect a deleted word after its spelling was added again', () => {
  const before = fixture()
  const deletion = (fallback?: string) =>
    editLibrary(before, draft => deleteManagedItem(draft, 'word', 'a'), { recoverWordId: fallback })
  const exact = deletion()
  const current = structuredClone(exact.after)
  current.words.new = { ...before.words.a, id: 'new', text: 'ＣＡＬＭ', groupId: 'new' }
  assert.throws(() => exact.undo(current), /同名词/)
  assert.throws(() => deletion('a').undo(current), /同名词/)
})

test('dissolved relation notes are archived and undo removes only its own archive entry', () => {
  const before = fixture()
  const edit = editLibrary(before, draft => { draft.synonymSets.s.wordIds = ['a'] })
  const { after } = edit
  assert.equal(after.relationArchive?.[0].notes, '原始笔记')
  assert.deepEqual(after.relationArchive?.[0].wordIds, ['a', 'c'])
  const current = structuredClone(after)
  current.relationArchive!.push({ ...after.relationArchive![0], id: 'later' })
  const undo = edit.undo(current).state
  assert.deepEqual(undo.synonymSets.s, before.synonymSets.s)
  assert.deepEqual(undo.relationArchive?.map(group => group.id), ['later'])
})

test('archive undo locates its own rows by content even if other undos changed their positions', () => {
  const before = fixture()
  const group = before.synonymSets.s
  const earlier = { ...group, kind: 'synonym' as const, notes: '之前的笔记' }
  const later = { ...earlier, notes: '后来的笔记' }
  before.relationArchive = [earlier]
  const edit = editLibrary(before, draft => {
    // @ts-expect-error An individual edit cannot replace or append to the archive.
    void draft.relationArchive
    // @ts-expect-error Settings belong to session actions.
    void draft.settings
    // @ts-expect-error An undoable edit cannot change a learning cycle.
    void draft.learning
    // @ts-expect-error Only entry and grading write daily activity.
    void draft.activity
    delete draft.synonymSets.s
  })
  const created = edit.after.relationArchive![1]
  assert.equal(created.notes, group.notes)
  const current = { ...edit.after, relationArchive: [later, created, earlier] }
  assert.deepEqual(edit.undo(current).state.relationArchive, [later, earlier])
  assert.equal(current.relationArchive.length, 3)

  // The record already exists, so this edit has no new history to undo.
  const repeated = editLibrary({ ...before, relationArchive: [created] }, draft => delete draft.synonymSets.s)
  assert.deepEqual(repeated.undo(repeated.after).state.relationArchive, [created])
})

test('commits and reloads maintain the same membership after deleting a word', () => {
  const input = normalizeState(fixture())
  delete input.words.a
  const draft = structuredClone(input)
  repairRelations(draft)
  assert.deepEqual(draft, decodeLibrary(JSON.stringify(draft)).state)
  assert.deepEqual(input.groups.g.wordIds, ['a', 'b'])
  assert.equal(draft.words.b.groupId, 'g')
  assert.deepEqual(draft.groups.g.wordIds, ['b'])
  assert.equal(draft.groups.g.kind, 'single')
  assert.deepEqual(draft.synonymSets, {})
})

test('edit publishes only validated drafts and recovers a deletion around later edits', () => {
  const before = repairRelations(fixture())
  before.stats.a = { level: 3, correct: 8, wrong: 1 }
  assert.throws(() => editLibrary(before, draft => { draft.words.a.text = '' }), /单词/)
  assert.equal(before.words.a.text, 'calm')
  const deletion = editLibrary(before, draft => deleteManagedItem(draft, 'word', 'a'), { recoverWordId: 'a' })
  assert.equal(deletion.after.stats.a, undefined)
  assert.equal(deletion.after.relationArchive?.[0].notes, '原始笔记')
  const undo = deletion.undo(deletion.after)
  assert.equal(undo.recovered, false)
  assert.deepEqual(undo.state.synonymSets.s, before.synonymSets.s)
  const later = structuredClone(deletion.after)
  later.groups.g.notes = 'later'
  const recovered = deletion.undo(later)
  assert.equal(recovered.recovered, true)
  assert.equal(recovered.state.groups.g.notes, 'later')
  assert.deepEqual(recovered.state.stats.a, before.stats.a)
  assert.throws(() => deletion.undo(recovered.state), /同名词/)
})

test('preview guards use the worker inputs, preserve curated metadata and allow review updates', () => {
  const before = repairRelations(fixture())
  before.groups.g.notes = 'keep'
  const { words, groups, settings: { threshold } } = before
  const preview = { words, groups, threshold, clusters: [['b', 'a'], ['c']] }
  const request = reclusterRequest(preview)
  assert.deepEqual(request, {
    threshold,
    words: Object.values(words).map(({ id, text, phonetic }) => ({ id, text, phonetic })),
    locked: [groups.g.wordIds],
  })
  const current = { ...before, stats: { a: { level: 1, correct: 1, wrong: 0 } } }
  assert.equal(matchesPreview(preview, current), true)
  assert.deepEqual(inspectClusters(preview, preview.clusters), { ...preview, multi: 1, grouped: 2 })
  assert.equal(matchesPreview(preview, current, threshold + .01), false)
  assert.throws(() => applyClusters(current, { ...preview, words: { ...words } }), /变化/)
  assert.throws(() => applyClusters(current, { ...preview, groups: { ...groups } }), /变化/)
  assert.throws(() => applyClusters(current, { ...preview, threshold: .9 }), /变化/)
  const edit = applyClusters(current, preview)
  assert.equal(edit.after.groups.g.notes, 'keep')
  assert.deepEqual(edit.after.groups.g.wordIds, ['b', 'a'])
  assert.deepEqual(edit.undo(edit.after).state.groups.g, before.groups.g)
  assert.deepEqual(edit.after.stats, current.stats)
})

test('reclustering rejects partial, duplicate or mixed memberships before repairing the draft', () => {
  const state = repairRelations(fixture())
  state.groups.g.notes = 'manual'
  const preview = { words: state.words, groups: state.groups, threshold: state.settings.threshold }
  for (const malformed of [null, undefined, true, 'abc', {}, [null], [{ id: 'a' }], [[42]]]) {
    assert.equal(inspectClusters(preview, malformed), null)
  }
  for (const clusters of [
    [], [['a', 'b']], [['c'], ['b'], ['a']], [['a', 'b', 'c']],
    [['a', 'c'], ['b']], [['c', 'b'], ['a']], [['a', 'b'], ['c', 'c']],
    [['a', 'b'], ['c'], ['c']], [['a', 'b'], ['c'], ['ghost']], [['a', 'b'], ['c'], []],
  ]) {
    assert.equal(inspectClusters(preview, clusters), null)
    assert.throws(() => applyClusters(state, { ...preview, clusters }), /分组预览/, JSON.stringify(clusters))
  }
  assert.deepEqual(state.groups.g.wordIds, ['a', 'b'])
  assert.equal(state.groups.g.notes, 'manual')
})

test('dissolution respects relation kind and order while untyped archives use their historical key', () => {
  const before = fixture()
  const shape = before.groups.g
  shape.name = '形近'
  shape.notes = '共同笔记'
  before.synonymSets = { g: { id: 'g', name: '近义', notes: '共同笔记', wordIds: ['a', 'b'], createdAt: 1 } }
  before.customSets = { g: { id: 'g', name: '自定义', notes: '共同笔记', wordIds: ['b', 'a'], createdAt: 1 } }
  const after = fixture()
  after.groups = {}
  after.synonymSets = {}
  const legacy = { ...before.synonymSets.g, name: '旧名称', createdAt: 99 }
  after.relationArchive = [legacy]
  archiveDissolvedRelations(before, after)
  assert.deepEqual(after.relationArchive.map(r => [r.kind, r.wordIds]), [
    [undefined, ['a', 'b']], ['custom', ['b', 'a']],
  ])
  after.relationArchive.shift()
  archiveDissolvedRelations(before, after)
  archiveDissolvedRelations(before, after)
  assert.deepEqual(after.relationArchive.map(r => r.kind), ['custom', 'shape', 'synonym'])
  before.synonymSets.g.notes = '更新笔记'
  archiveDissolvedRelations(before, after)
  assert.equal(after.relationArchive.length, 4)
  assert.equal(after.relationArchive.at(-1)?.notes, '更新笔记')
})

test('legacy singleton migration only checks the ID and never duplicates a previous archive', () => {
  const library = fixture()
  library.synonymSets.s.wordIds = ['a']
  library.relationArchive = [{ ...library.synonymSets.s, kind: 'custom', notes: '旧笔记', wordIds: ['c'] }]
  const migrated = normalizeState(library)
  assert.deepEqual(migrated.synonymSets, {})
  assert.deepEqual(migrated.relationArchive, library.relationArchive)
})

test('validated imports preserve coverage, normalize kinds and archive the deduplicated legacy membership', () => {
  const input = fixture()
  input.groups.g.kind = 'single'
  input.groups.c.kind = 'confusable'
  input.groups.empty = { id: 'empty', wordIds: [], createdAt: 0, manual: false }
  input.synonymSets.s.wordIds = ['c', 'c']
  input.customSets = {
    lone: { ...input.synonymSets.s, id: 'lone' },
    full: { ...input.synonymSets.s, id: 'full', wordIds: ['c', 'a', 'c'] },
  }
  const raw = JSON.stringify(input)
  const tables = validateLibraryTables(input)
  assert.deepEqual(tables.synonymSets.s.wordIds, ['c'])
  assert.deepEqual(tables.customSets!.full.wordIds, ['c', 'a'])
  const normalized = normalizeState(input)
  assert.deepEqual(decodeLibrary(raw).state, normalized)
  assert.deepEqual(Object.keys(normalized.groups), ['g', 'c'])
  assert.equal(normalized.groups.g.kind, 'confusable')
  assert.equal(normalized.groups.c.kind, 'single')
  assert.deepEqual(normalized.synonymSets, {})
  assert.deepEqual(normalized.relationArchive, [{ ...input.synonymSets.s, wordIds: ['c'] }])
  assert.deepEqual(Object.keys(normalized.customSets!), ['full'])
  assert.deepEqual(normalized.customSets!.full.wordIds, ['c', 'a'])
  normalized.groups.g.wordIds.reverse()
  assert.equal(JSON.stringify(input), raw)

  input.customSets.overlap = { ...input.customSets.full, id: 'overlap', wordIds: ['b', 'a'] }
  const overlapping = normalizeState(input)
  assert.deepEqual(overlapping.customSets!.overlap.wordIds, ['b', 'a'])
  assert.deepEqual(overlapping.customSets!.full.wordIds, ['c', 'a'])
  assert.deepEqual(decodeLibrary(JSON.stringify(input)).state, overlapping)
  input.groups.g.wordIds.push('a')
  assert.throws(() => normalizeState(input), /单词与分组关系不一致/)
  assert.throws(() => decodeLibrary(JSON.stringify(input)), /单词与分组关系不一致/)
})

test('final validation reuses repaired private memberships and leaves the source lists untouched', () => {
  const source = fixture()
  source.customSets = { x: { ...source.synonymSets.s, id: 'x', wordIds: ['b', 'a'] } }
  const draft = structuredClone(source)
  draft.synonymSets.s.wordIds = ['c', 'missing', 'a', 'c']
  draft.customSets!.x.wordIds = ['b', 'b', 'a']
  const result = finalizeLibraryDraft(source, draft)
  assert.deepEqual(result.synonymSets.s.wordIds, ['c', 'a'])
  assert.deepEqual(result.customSets!.x.wordIds, ['b', 'a'])
  assert.equal(result.synonymSets.s.wordIds, draft.synonymSets.s.wordIds)
  assert.equal(result.customSets!.x.wordIds, draft.customSets!.x.wordIds)
  assert.notEqual(result.customSets!.x.wordIds, source.customSets.x.wordIds)
  assert.deepEqual(source.synonymSets.s.wordIds, ['a', 'c'])
})

test('shape repair allocates IDs only for missing words, keeping colliding groups and word order', () => {
  const state = fixture()
  state.groups = { reserved: { ...state.groups.c, id: 'reserved' } }
  state.synonymSets.s.wordIds = ['a', 'missing']
  const allocations: string[] = []
  const options = {
    migrate: true,
    newSingletonId(wordId: string) {
      allocations.push(wordId)
      return 'reserved'
    },
  }
  repairRelations(state, options)
  assert.deepEqual(allocations, ['a', 'b'])
  assert.deepEqual(Object.keys(state.groups), ['reserved', 'reserved-2', 'reserved-3'])
  assert.deepEqual(Object.values(state.words).map(word => word.groupId), ['reserved-2', 'reserved-3', 'reserved'])
  assert.deepEqual(state.relationArchive?.[0].wordIds, ['a', 'missing'])
  assert.deepEqual(repairRelations(structuredClone(state), options), state)
  assert.deepEqual(allocations, ['a', 'b'])
})

test('repair prioritizes multi-member shape groups and keeps the first surviving singleton in table order', () => {
  const state = fixture()
  const lone = { wordIds: ['c'], manual: false, createdAt: 1 }
  state.groups = {
    redundant: { ...lone, id: 'redundant', wordIds: ['a'] },
    ignored: { ...lone, id: 'ignored', wordIds: ['gone'] },
    first: { ...lone, id: 'first', wordIds: ['c', 'gone', 'c'] },
    later: { ...lone, id: 'later' },
    g: { ...state.groups.g, wordIds: ['b', 'gone', 'a', 'b'] },
  }
  const ordered = ['c', 'gone', 'a', 'c', 'gone']
  state.synonymSets.s.wordIds = ordered
  state.customSets = { theme: { ...state.synonymSets.s, id: 'theme' } }

  repairRelations(state)
  assert.deepEqual(Object.keys(state.groups), ['first', 'g'])
  assert.deepEqual(state.groups.g.wordIds, ['b', 'a'])
  assert.equal(state.words.a.groupId, 'g')
  assert.equal(state.words.c.groupId, 'first')
  assert.deepEqual(state.synonymSets.s.wordIds, ['c', 'a'])
  assert.deepEqual(state.customSets.theme.wordIds, ['c', 'a'])
  assert.deepEqual(ordered, ['c', 'gone', 'a', 'c', 'gone'])
  assert.deepEqual(repairRelations(structuredClone(state)), state)
})

test('undo preserves later review data, settings and activity, and appends reinserted keys in original order', () => {
  const before = repairRelations(fixture())
  before.stats.b = { level: 1, correct: 0, wrong: 1 }
  const { after, undo } = editLibrary(before, draft => deleteManagedItem(draft, 'word', 'a'))
  const current = {
    ...after,
    learning: { ...after.learning, addCount: after.learning.addCount + 1 },
    activity: { ...after.activity, today: { added: 1, reviewed: 0 } },
    settings: { ...after.settings, threshold: .8 },
    stats: { b: { level: 2, correct: 1, wrong: 1 } },
  }
  const { state } = undo(current)
  assert.deepEqual(Object.keys(state.words), ['b', 'c', 'a'])
  assert.deepEqual(state.stats, current.stats)
  assert.deepEqual(state.learning, current.learning)
  assert.deepEqual(state.activity, current.activity)
  assert.deepEqual(state.settings, current.settings)
  assert.deepEqual(state.synonymSets, before.synonymSets)
  state.words.a.gloss = 'later'
  state.groups.g.wordIds.reverse()
  state.stats.b.level++
  state.activity.today.added++
  assert.equal(before.words.a.gloss, '平静')
  assert.deepEqual(before.groups.g.wordIds, ['a', 'b'])
  assert.equal(current.stats.b.level, 2)
  assert.equal(current.activity.today.added, 1)
  assert.equal(after.activity.today, undefined)
})

test('immediate undo restores definitions without changing shared membership', () => {
  const before = repairRelations(fixture())
  const { after, undo } = editLibrary(before, draft => { draft.words.b.gloss = '香膏' })
  const { state } = undo(after)
  assert.deepEqual(state.words, before.words)
  assert.deepEqual(state.synonymSets, after.synonymSets)
})

test('undo preserves surviving key order and rejects a later change to a touched row only', () => {
  const before = repairRelations(fixture())
  const { after, undo } = editLibrary(before, draft => {
    draft.words.b.gloss = '香膏'
    const a = draft.words.a
    delete draft.words.a
    draft.words.a = a
  })
  assert.deepEqual(Object.keys(undo(after).state.words), ['b', 'c', 'a'])
  const changed = structuredClone(after)
  changed.words.c.gloss = '安宁'
  assert.equal(undo(changed).state.words.c.gloss, '安宁')
  changed.words.b.meanings.push({ pos: 'n.', en: 'healing' })
  assert.throws(() => undo(changed), /相关词条/)
  assert.equal(changed.words.b.gloss, '香膏')
  assert.equal(changed.words.c.gloss, '安宁')
})

test('a newly inserted word is removed on undo even if the table size did not change', () => {
  const before = repairRelations(fixture())
  const { after, undo } = editLibrary(before, draft => {
    draft.words.d = { ...draft.words.c, id: 'd', text: 'quiet' }
    draft.groups.c.wordIds = ['d']
    deleteManagedItem(draft, 'word', 'c')
  })
  assert.deepEqual(undo(after).state.words, before.words)
  assert.deepEqual(undo(after).state.groups, before.groups)
  assert.deepEqual(undo(after).state.synonymSets, before.synonymSets)
})
