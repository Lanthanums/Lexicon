import {test} from 'node:test'
import assert from 'node:assert/strict'
import {RELATION_KINDS,type DragItem,type GroupRef,type LibrarySnapshot,type LibraryState} from '../src/types/index'
import {dropKindAt,mergeGroups,removeGroupMember,saveGroup} from '../src/lib/grouping'
import {repairRelations} from '../src/lib/relations'
import {applyClusters,editLibrary} from '../src/lib/libraryEdits'
import {normalizeState} from '../src/lib/state'
import {deriveManagementView} from '../src/lib/managementView'
import {editableWord,openManagementDraft,saveManagementEdits} from '../src/lib/managementEdits'
import {hasCachedSynonymEvidence,lookupSynonyms} from '../src/platform/synonyms'

function fixture():LibraryState {
 const words=Object.fromEntries('abcdefxy'.split('').map((id,i)=>[id,{id,text:id,gloss:'含义'+id,meanings:[],groupId:id,addedAt:i,source:'manual' as const}]))
 return {words,groups:Object.fromEntries(Object.keys(words).map(id=>[id,{id,wordIds:[id],manual:false,kind:'single' as const,createdAt:1}])),synonymSets:{},customSets:{},stats:{a:{correct:8,wrong:1,level:3}},settings:{threshold:.7,dictProviders:[]},learning:{enabled:false,addCount:0,traces:[]},activity:{}}
}
function grouped(){const s=fixture();saveGroup(s,{kind:'shape'},{name:'形近',notes:'字形笔记',wordIds:['a','b','c']});saveGroup(s,{kind:'synonym'},{name:'意思',notes:'语义笔记',wordIds:['d','e']});return repairRelations(s)}

test('new groups never replace an occupied ID in the target relation table', t => {
  const id = '00000000-0000-4000-8000-000000000001'
  t.mock.method(crypto, 'randomUUID', () => id)
  const state = fixture()
  const create = (wordIds: string[]) => saveGroup(state, { kind: 'custom' }, { name: '', notes: '', wordIds })
  const first = create(['a', 'b'])
  const second = create(['c', 'd'])
  const drop = mergeGroups(state, { ref: { kind: 'isolated', id: 'x' } }, { kind: 'isolated', id: 'y' }, 'custom')
  assert.deepEqual([first.id, second.id, drop.id], [id, id + '-2', id + '-3'])
  assert.deepEqual(Object.values(state.customSets!).map(row => row.wordIds), [['a', 'b'], ['c', 'd'], ['y', 'x']])

  const synonym = saveGroup(state, { kind: 'synonym' }, { name: '', notes: '', wordIds: ['e', 'f'] })
  assert.equal(synonym.id, id)
  const moved = saveGroup(state, first, { kind: 'synonym', name: '', notes: '', wordIds: ['b', 'a'] })
  assert.equal(moved.id, id + '-2')
  assert.deepEqual(state.synonymSets[id].wordIds, ['e', 'f'])
  assert.deepEqual(state.customSets![second.id].wordIds, ['c', 'd'])
})

test('regrouping reserves earlier allocations and retained groups in either order', t => {
  const id = '00000000-0000-4000-8000-000000000002'
  t.mock.method(crypto, 'randomUUID', () => id)
  const state = fixture()
  saveGroup(state, { kind: 'shape' }, { name: '保留', notes: '手工笔记', wordIds: ['b', 'a'] })
  const before = repairRelations(state)
  const { words, groups, settings } = before
  for (const clusters of [
    [['b', 'a'], ['c', 'd'], ['e', 'f'], ['x'], ['y']],
    [['c', 'd'], ['e', 'f'], ['x'], ['y'], ['b', 'a']],
  ]) {
    const edit = applyClusters(before, { words, groups, threshold: settings.threshold, clusters })
    assert.deepEqual(edit.after.groups[id], before.groups[id])
    assert.deepEqual(edit.after.groups[id + '-2'].wordIds, ['c', 'd'])
    assert.deepEqual(edit.after.groups[id + '-3'].wordIds, ['e', 'f'])
    assert.deepEqual(edit.undo(edit.after).state.groups, before.groups)
  }
})

test('group operations can use a read-only word table without ratings or session data', () => {
  const words: LibrarySnapshot['words'] = fixture().words
  const groups: Parameters<typeof saveGroup>[0] = { words, groups: {}, synonymSets: {} }
  const created = saveGroup(groups, { kind: 'shape' }, { name: '', notes: '', wordIds: ['a', 'b', 'c'] })
  removeGroupMember(groups, created, 'a')
  assert.deepEqual(groups.groups[created.id].wordIds, ['b', 'c'])
  assert.equal(words.a.groupId, 'a')
  assert.equal(words.b.groupId, 'b')
})

test('removing the first member cannot overwrite the group that grew from its singleton', () => {
 const before = fixture()
 delete before.groups.a
 delete before.groups.b
 delete before.groups.c
 const id = 'single-a'
 before.groups[id] = {id, wordIds:['a','b','c'], name:'字形辨析', notes:'保留笔记', manual:false, createdAt:1}
 for (const wordId of ['a','b','c']) before.words[wordId].groupId = id
 const {after, undo} = editLibrary(before, draft => removeGroupMember(draft, {kind:'shape', id}, 'a'))
 assert.deepEqual(after.groups[id], {...before.groups[id], kind:'confusable', wordIds:['b','c']})
 assert.notEqual(after.words.a.groupId, id)
 assert.equal(deriveManagementView(after).relations.a.length, 0)
 assert.deepEqual(after.stats.a, before.stats.a)
 assert.deepEqual(undo(after).state.groups[id].wordIds, ['a','b','c'])
})

test('two isolated words create the selected group, can be edited, and can be undone',()=>{
 const before=fixture()
 const {value:result, after, undo}=editLibrary(before, draft =>
   mergeGroups(draft,{ref:{kind:'isolated',id:'x'}},{kind:'isolated',id:'y'},'custom'))
 assert.equal(result.kind,'custom')
 assert.equal(after.customSets![result.id].pendingTypeChoice,undefined)
 assert.deepEqual(after.customSets![result.id].wordIds,['y','x'])
 const edited=structuredClone(after)
 assert.deepEqual(saveGroup(edited,result,{kind:'synonym',name:'',notes:'',wordIds:['y','x']}),{kind:'synonym',id:result.id})
 assert.deepEqual(edited.synonymSets[result.id].wordIds,['y','x'])
 assert.deepEqual(after.stats,before.stats)
 const restored=undo(after).state
 assert.equal(deriveManagementView(restored).relations.x.length,0)
 assert.equal(Object.keys(restored.customSets!).length,0)
})

test('isolated into a typed card joins when the target type is selected; same-type whole cards union without losing notes',()=>{
 const s=grouped(),target=Object.values(s.groups).find(g=>g.wordIds.length>1)!
 const {value:result,after:joined}=editLibrary(s,draft=>mergeGroups(draft,{ref:{kind:'isolated',id:'x'}},{kind:'shape',id:target.id},'shape'))
 assert.equal(result.kind,'shape');assert.equal(joined.groups[target.id].wordIds.length,4)
 const second=saveGroup(joined,{kind:'shape'},{name:'第二组',notes:'另一条笔记',wordIds:['f','y']})
 const {after}=editLibrary(joined,draft=>mergeGroups(draft,{ref:second},{kind:'shape',id:target.id},'shape'))
 assert.equal(after.groups[target.id].wordIds.length,6);assert.ok(!after.groups[second.id]);assert.match(after.groups[target.id].notes!,/另一条笔记/)
 assert.equal(after.words.y.groupId,target.id)
})

test('cross-type cards consume their selected relations but preserve unrelated memberships and every word',()=>{
 const s=grouped(),shape=Object.values(s.groups).find(g=>g.wordIds.length>1)!,near=Object.values(s.synonymSets)[0]
 const other=saveGroup(s,{kind:'synonym'},{name:'别的关系',notes:'保留',wordIds:['a','f']})
 const result=mergeGroups(s,{ref:{kind:'shape',id:shape.id}},{kind:'synonym',id:near.id},'custom')
 assert.equal(result.kind,'custom');assert.equal(s.customSets![result.id].wordIds.length,5)
 assert.deepEqual(s.synonymSets[other.id].wordIds,['a','f']);assert.ok(!s.synonymSets[near.id]);assert.equal(Object.keys(s.words).length,8)
 assert.match(s.customSets![result.id].notes,/字形笔记/);assert.match(s.customSets![result.id].notes,/语义笔记/)
 assert.deepEqual(s.stats.a,{correct:8,wrong:1,level:3})
})

test('dragging one word between shape and synonym cards preserves the source relationship and appends to the target',()=>{
 const before=grouped()
 const shape=Object.values(before.groups).find(g=>g.wordIds.length>1)!,near=Object.values(before.synonymSets)[0]
 const shapeRef={kind:'shape' as const,id:shape.id},nearRef={kind:'synonym' as const,id:near.id}

 const {value:joinedNear, after:s, undo}=editLibrary(before,draft =>
   mergeGroups(draft,{ref:shapeRef,wordId:'a'},nearRef,'synonym'))
 assert.deepEqual(joinedNear,nearRef)
 assert.deepEqual(s.groups[shape.id].wordIds,['a','b','c'])
 assert.deepEqual(s.synonymSets[near.id].wordIds,['d','e','a'])
 assert.deepEqual(undo(s).state.synonymSets,before.synonymSets)

 const {value:joinedShape,after}=editLibrary(s,draft=>mergeGroups(draft,{ref:nearRef,wordId:'d'},shapeRef,'shape'))
 assert.deepEqual(joinedShape,shapeRef)
 assert.deepEqual(after.groups[shape.id].wordIds,['a','b','c','d'])
 assert.deepEqual(after.synonymSets[near.id].wordIds,['d','e','a'])
 assert.equal(Object.keys(after.customSets!).length,0)
 const view=deriveManagementView(normalizeState(after))
 for (const id of ['a','d']){
  assert.deepEqual(view.relations[id].map(({kind,id}) => ({kind,id})), [shapeRef, nearRef])
 }
})

test('creating another custom group preserves every earlier membership and manual order',()=>{
 const s=fixture(),shape=saveGroup(s,{kind:'shape'},{name:'shape',notes:'',wordIds:['b','a']}),near=saveGroup(s,{kind:'synonym'},{name:'near',notes:'',wordIds:['a','c']}),custom=saveGroup(s,{kind:'custom'},{name:'theme',notes:'',wordIds:['a','d']})
 const links = () => deriveManagementView(s).relations.a.map(({ kind, id }) => ({ kind, id }))
 assert.deepEqual(links(), [shape, near, custom])
 const next=saveGroup(s,{kind:'custom'},{name:'new',notes:'',wordIds:['e','a']})
 assert.deepEqual(links(), [shape, near, custom, next])
 assert.deepEqual(s.customSets![next.id].wordIds,['e','a'])
 assert.deepEqual(s.customSets![custom.id].wordIds,['a','d'])
 assert.equal(deriveManagementView(s).relations.d.length,1)
})

test('editing, dragging and removing a shared word affects only the selected synonym groups', () => {
 const state = grouped()
 const a = {kind:'synonym' as const, id:Object.keys(state.synonymSets)[0]}
 const b = saveGroup(state,{kind:'synonym'},{name:'另一义项',notes:'第二组笔记',wordIds:['d','y']})
 const c = saveGroup(state,{kind:'synonym'},{name:'第三义项',notes:'第三组笔记',wordIds:['x','f']})
 mergeGroups(state,{ref:a,wordId:'d'},c,'synonym')
 assert.deepEqual(state.synonymSets[a.id].wordIds,['d','e'])
 assert.deepEqual(state.synonymSets[b.id].wordIds,['d','y'])
 assert.deepEqual(state.synonymSets[c.id].wordIds,['x','f','d'])
 removeGroupMember(state,c,'d')
 const saved = repairRelations(state)
 assert.deepEqual(saved.synonymSets[c.id].wordIds,['x','f'])
 assert.deepEqual(deriveManagementView(saved).relations.d.filter(link => link.kind === 'synonym').map(link => link.id),[a.id,b.id])
})

test('invalid targets never partially mutate a draft; normalized custom data retains notes and ordering',()=>{
 const s=fixture(),before=structuredClone(s);assert.throws(()=>mergeGroups(s,{ref:{kind:'isolated',id:'a'}},{kind:'custom',id:'missing'},'custom'));assert.deepEqual(s,before)
 const result=mergeGroups(s,{ref:{kind:'isolated',id:'a'}},{kind:'isolated',id:'b'},'custom');s.customSets![result.id].notes='自定义笔记'
 const round=normalizeState(JSON.parse(JSON.stringify(s)));assert.deepEqual(round.customSets,s.customSets)
 round.customSets!.other={...round.customSets![result.id],id:'other',name:'第二主题',wordIds:['a','c','a']}
 const normalized=normalizeState(round)
 assert.deepEqual(normalized, repairRelations(structuredClone(round)))
 assert.deepEqual(normalized.customSets!.other.wordIds,['a','c'])
})

test('all three choices apply the same rules across the nine card pairs and six member pairs', () => {
 const kinds = ['shape','synonym','isolated'] as const
 for (const fromKind of kinds) for (const targetKind of kinds) {
  for (const singleMember of (fromKind === 'isolated' ? [false] : [false,true])) {
   for (const chosen of RELATION_KINDS) {
    const state = fixture()
    const from: GroupRef = fromKind === 'isolated' ? {kind:'isolated',id:'a'} :
      saveGroup(state,{kind:fromKind},{name:'来源',notes:'来源笔记',wordIds:['a','b']})
    const target: GroupRef = targetKind === 'isolated' ? {kind:'isolated',id:'d'} :
      saveGroup(state,{kind:targetKind},{name:'目标',notes:'目标笔记',wordIds:['d','e']})
    repairRelations(state)
    const source: DragItem = singleMember ? {ref:from,wordId:'a'} : {ref:from}
    const choice = deriveManagementView(state).previewDrop(source, target, state.settings.threshold).choices[chosen]
    const single = singleMember || fromKind === 'isolated'
    const action = single ? (targetKind === chosen ? 'join' : 'create') :
      targetKind === 'isolated' && fromKind === chosen ? 'join' : 'merge'
    const effect = singleMember && (fromKind !== chosen || chosen === 'synonym') ? 'copy' : 'move'
    assert.deepEqual(choice, { allowed: true, action, effect })
    const {value:result, after} = editLibrary(state, draft=> mergeGroups(draft,source,target,chosen))
    const view = deriveManagementView(after)
    const find = (ref:GroupRef) => view.cards.find(card => card.kind === ref.kind && card.id === ref.id)
    assert.equal(result.kind,chosen)
    assert.deepEqual(find(result)?.words.map(word=>word.id),
      ['d', ...(targetKind==='isolated'?[]:['e']), 'a', ...(!singleMember&&fromKind!=='isolated'?['b']:[])])
    if(targetKind === chosen) assert.equal(result.id,target.id)
    if(targetKind !== 'isolated' && targetKind !== chosen) assert.equal(!!find(target),singleMember || fromKind === 'isolated')
    if(fromKind !== 'isolated' && result.id !== from.id) {
     assert.equal(!!find(from),singleMember && (fromKind !== chosen || chosen === 'synonym'))
    }
    assert.deepEqual(after.stats,fixture().stats)
    normalizeState(after)
   }
  }
 }
})

test('heretic and lethal examples preserve relationships outside the chosen type', () => {
 const state = fixture()
 for(const [id,text] of Object.entries({a:'heretic',b:'hermetic',c:'dissident',d:'fatal',e:'lethal',f:'leather'})){
  state.words[id].text=text
 }
 const spelling = saveGroup(state,{kind:'shape'},{name:'形近',notes:'字形',wordIds:['a','b']})
 const near = saveGroup(state,{kind:'synonym'},{name:'致命',notes:'用法',wordIds:['d','e']})
 const dissident = mergeGroups(state,{ref:spelling,wordId:'a'},{kind:'isolated',id:'c'},'synonym')
 const leather = mergeGroups(state,{ref:near,wordId:'e'},{kind:'isolated',id:'f'},'shape')
 assert.deepEqual(state.groups[spelling.id].wordIds,['a','b'])
 assert.deepEqual(state.synonymSets[dissident.id].wordIds,['c','a'])
 assert.deepEqual(state.synonymSets[near.id].wordIds,['d','e'])
 assert.deepEqual(state.groups[leather.id].wordIds,['f','e'])
})

test('exclusive memberships in uninvolved groups block only the affected drop choices', () => {
 const state = grouped()
 const source = {ref:{kind:'shape' as const,id:state.words.a.groupId}}
 const target = {kind:'synonym' as const,id:Object.keys(state.synonymSets)[0]}
 const otherShape = saveGroup(state,{kind:'shape'},{name:'别组',notes:'别组笔记',wordIds:['d','f']})
 const otherCustom = saveGroup(state,{kind:'custom'},{name:'别组',notes:'自定义笔记',wordIds:['a','x']})
 repairRelations(state)
 const before = structuredClone(state)
 const { choices } = deriveManagementView(state).previewDrop(source, target, state.settings.threshold)
 assert.ok(!choices.shape.allowed && choices.custom.allowed)
 assert.match(choices.shape.reason,/其他形近组/)
 assert.equal(choices.custom.action,'merge')
 assert.throws(()=>mergeGroups(state,source,target,'shape'),/其他形近组/)
 assert.deepEqual(state,before)
 mergeGroups(state,source,target,'custom')
 assert.deepEqual(state.groups[otherShape.id],before.groups[otherShape.id])
 assert.deepEqual(state.customSets![otherCustom.id],before.customSets![otherCustom.id])
})

test('self drops and duplicate memberships are invalid while an added relationship remains available', () => {
 const state=grouped()
 const shape: GroupRef={kind:'shape',id:state.words.a.groupId}
 const synonym=saveGroup(state,{kind:'synonym'},{name:'现有近义',notes:'',wordIds:['a','f']})
 const { previewDrop } = deriveManagementView(state)
 const choices = (target: GroupRef) => previewDrop({ref:shape,wordId:'a'}, target, state.settings.threshold).choices
 assert.ok(RELATION_KINDS.every(kind=>!choices(shape)[kind].allowed))
 assert.deepEqual(choices(synonym).synonym,{allowed:false,reason:'已在当前组'})
 assert.deepEqual(choices({kind:'isolated',id:'f'}).synonym,{allowed:false,reason:'已有相同分组'})
 assert.equal(choices(synonym).custom.allowed,true)
})

test('hit areas expand with hysteresis and keep a stationary pointer on the highlighted choice', () => {
 assert.equal(dropKindAt(.32,null),'shape')
 assert.equal(dropKindAt(.49,'shape'),'shape')
 assert.equal(dropKindAt(.51,'shape'),'synonym')
 assert.equal(dropKindAt(.49,'synonym'),'synonym')
 assert.equal(dropKindAt(.75,'synonym'),'custom')
 assert.equal(dropKindAt(.71,'custom'),'custom')
 assert.equal(dropKindAt(.24,'synonym'),'shape')
 for(let x=0;x<=1;x+=.01){
  for(const active of [null,...RELATION_KINDS]){
   const entered=dropKindAt(x,active)
   assert.equal(dropKindAt(x,entered),entered)
  }
 }
})

test('recommendations use spelling and cached direct senses independently without starting a request', async t => {
 const state=fixture()
 const source={ref:{kind:'isolated' as const,id:'a'}}, target={kind:'isolated' as const,id:'b'}
 state.words.a.text='adviser';state.words.b.text='advisor'
 const query=t.mock.method(globalThis,'fetch',async()=>Response.json({
  lookup:{adviser:['sense']},
  senses:{sense:{id:'sense',pos:'n',definition:'a person who advises',terms:['adviser','advisor']}},
 }))
 const { previewDrop } = deriveManagementView(state)
 const recommendations = (threshold = state.settings.threshold) =>
   previewDrop(source, target, threshold, hasCachedSynonymEvidence).recommended
 assert.deepEqual(recommendations(),['shape'])
 assert.deepEqual(recommendations(.95),[])
 assert.equal(query.mock.callCount(),0)
 await lookupSynonyms('adviser')
 assert.deepEqual(recommendations(),['shape','synonym'])
 state.words.b.text='dissident'
 assert.deepEqual(deriveManagementView(state).previewDrop(source, target, .7, hasCachedSynonymEvidence).recommended,[])
 assert.equal(query.mock.callCount(),1)
})

test('a shape edit from an isolated word preserves the selected member’s custom group', () => {
  const state = fixture()
  const custom = saveGroup(state, { kind: 'custom' }, { name: '主题', notes: '保留', wordIds: ['b', 'c'] })
  const edit = { ...editableWord(state.words.b), gloss: ' 新释义 ', meanings: [{ pos: 'n.', en: 'example' }] }
  const { after } = editLibrary(state, draft=>saveManagementEdits(draft, {
    ...openManagementDraft(state, { kind: 'isolated', id: 'a' }),
    kind: 'shape', ids: ['a', 'b'], edits: { b: edit }, mastery: { b: 4 },
  }, 1000))
  assert.deepEqual(after.groups[after.words.a.groupId].wordIds, ['a', 'b'])
  assert.deepEqual(after.customSets?.[custom.id].wordIds, ['b', 'c'])
  assert.equal(after.customSets?.[custom.id].notes, '保留')
  assert.equal(after.words.b.gloss, '新释义')
  assert.deepEqual(after.words.b.meanings, edit.meanings)
  assert.notStrictEqual(after.words.b.meanings, edit.meanings)
  assert.equal(after.stats.b.level, 4)
  assert.equal(after.stats.b.correct, 0)
})

test('a type conversion only moves final selected members to the new relation', () => {
  const state = fixture()
  const custom = saveGroup(state, { kind: 'custom' }, { name: '主题', notes: '保留', wordIds: ['b', 'd'] })
  const shape = saveGroup(state, { kind: 'shape' }, { name: '形近', notes: '', wordIds: ['a', 'b'] })
  const converted = saveGroup(state, shape, { kind: 'custom', name: '新组', notes: '', wordIds: ['a', 'c'] })
  assert.equal(converted.id, shape.id)
  assert.deepEqual(state.customSets?.[converted.id].wordIds, ['a', 'c'])
  assert.deepEqual(state.customSets?.[custom.id].wordIds, ['b', 'd'])
})

test('drag previews consult existing memberships and commits recheck conflicts without that index', () => {
  const state = grouped()
  saveGroup(state, { kind: 'synonym' }, { name: '相关', notes: '', wordIds: ['a', 'x', 'y'] })
  const source = { ref: { kind: 'isolated', id: 'a' } } as const
  const target = { kind: 'isolated', id: 'x' } as const
  let built = false
  function noScan<T extends object>(values: T) {
    return new Proxy(values, {
      ownKeys(table) {
        if (built) throw new Error('preview enumerated a group table')
        return Reflect.ownKeys(table)
      },
    })
  }
  const { previewDrop } = deriveManagementView({
    words: state.words,
    groups: noScan(state.groups),
    synonymSets: noScan(state.synonymSets),
    customSets: noScan(state.customSets!),
  })
  built = true
  const { choices, recommended } = previewDrop(source, target, state.settings.threshold)
  assert.deepEqual(choices.shape, { allowed: true, action: 'create', effect: 'move' })
  const { after } = editLibrary(state, draft => mergeGroups(draft, source, target, 'shape'))
  assert.deepEqual(after.groups[state.words.a.groupId].wordIds, ['b', 'c'])
  assert.ok(choices.custom.allowed)
  assert.ok(recommended.includes('synonym'))

  saveGroup(state, { kind: 'custom' }, { name: '后来添加', notes: '', wordIds: ['a', 'x'] })
  assert.throws(() => editLibrary(state, draft => mergeGroups(draft, source, target, 'custom')), /已有相同分组/)
})

test('all drop choices share the same validated source and target members', () => {
  const state = grouped()
  const source = { ref: { kind: 'shape', id: state.words.a.groupId } } as const
  const target = { kind: 'synonym', id: Object.keys(state.synonymSets)[0] } as const
  // Skip the spelling recommendation by exceeding the pair limit so the reads
  // measure membership validation alone.
  for (let i = 0; i < 30; i++) {
    const id = 'candidate-' + i
    state.words[id] = { ...state.words.a, id, text: id }
    state.groups[source.ref.id].wordIds.push(id)
  }
  const words = state.words
  const reads = new Map<string, number>()
  state.words = new Proxy(words, {
    get(table, key, receiver) {
      if (typeof key === 'string') reads.set(key, (reads.get(key) ?? 0) + 1)
      return Reflect.get(table, key, receiver)
    },
  })
  const { previewDrop } = deriveManagementView(state)
  reads.clear()
  const { choices } = previewDrop(source, target, state.settings.threshold)
  assert.ok(RELATION_KINDS.every(kind => choices[kind].allowed))
  assert.equal(reads.size, 35)
  assert.equal(Math.max(...reads.values()), 1)
})

test('one-word custom drag copies membership, forbids duplicate targets, and leaves unrelated groups intact after undo', () => {
  const state = grouped()
  const create = (name: string, wordIds: string[]) => saveGroup(state, {kind:'custom'}, {name,notes:name,wordIds})
  const first = create('本周', ['a','b'])
  const second = create('课文', ['a','c'])
  const target = create('考试', ['f','d'])
  const source = { ref:first, wordId:'a' }
  const choice = deriveManagementView(state).previewDrop(source, target, .7).choices.custom
  assert.deepEqual(choice, {allowed:true, action:'join', effect:'copy'})
  const joined = editLibrary(state, draft => mergeGroups(draft, source, target, 'custom'))
  const links = (s: LibraryState) => deriveManagementView(s).relations.a.filter(l => l.kind === 'custom').map(l => l.id)
  assert.deepEqual(links(joined.after), [first.id, second.id, target.id])
  assert.deepEqual(joined.after.stats, state.stats)
  assert.equal(deriveManagementView(joined.after).previewDrop(source,target,.7).choices.custom.allowed, false)
  const removed = editLibrary(joined.after, draft => removeGroupMember(draft, target, 'a'))
  assert.deepEqual(links(removed.after), [first.id, second.id])
  assert.deepEqual(removed.undo(removed.after).state.customSets, joined.after.customSets)
  assert.deepEqual(joined.undo(joined.after).state.customSets, state.customSets)
})

test('editing a note and joining a word retain a legacy name without guessing its origin', () => {
  for (const name of ['近义组长', '近义组 · 字面组名', '自定义组-原名', '旧名 · 近义词', 'a / b']) {
    const state = fixture()
    const ref = saveGroup(state, { kind: 'custom' }, { name, notes: '', wordIds: ['a', 'b'] })
    const groups = state.customSets!
    delete groups[ref.id].nameSource
    const draft = openManagementDraft(state, ref)
    saveManagementEdits(state, { ...draft, notes: '更新笔记' })
    assert.equal(groups[ref.id].name, name)
    assert.equal(groups[ref.id].nameSource, undefined)
    mergeGroups(state, { ref: { kind: 'isolated', id: 'x' } }, ref, 'custom')
    const reloaded = normalizeState(state).customSets![ref.id]
    assert.deepEqual(reloaded.wordIds, ['a', 'b', 'x'])
    assert.equal(reloaded.name, name)
    assert.equal(reloaded.nameSource, undefined)
    assert.equal(reloaded.notes, '更新笔记')
    saveManagementEdits(state, { ...openManagementDraft(state, ref), name: '近义组长 · 近义词' })
    assert.equal(groups[ref.id].name, '近义组长 · 近义词')
    assert.equal(groups[ref.id].nameSource, 'manual')
  }
})
