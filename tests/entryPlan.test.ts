import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createEntryPlanner, isTie, createEntryPrefetch } from '../src/lib/entryPlan'
import { createEntryEvidence } from '../src/platform/synonyms'
import { insertPlanned } from '../src/lib/batchEntry'
import { deriveManagementView } from '../src/lib/managementView'
import { reconcileRelations } from '../src/lib/relations'
import { prepareSpelling, similarityScore } from '../src/lib/similarity'
import type { LibraryState } from '../src/types/index'

type Planner = ReturnType<typeof createEntryPlanner>
const planEntry = (input: Parameters<Planner['planEntry']>[0], state: LibraryState, signal: AbortSignal) =>
  createEntryPlanner(state, signal, createEntryEvidence(state.settings.synonymApiKey ?? '', signal)).planEntry(input)

function fixture(): LibraryState {
  const words = Object.fromEntries(['calm', 'serene', 'unagitated', 'tranquill', 'balm'].map((text,i) => [text, {id:text,text,gloss:text,meanings:[],groupId:text,addedAt:i,source:'manual' as const}]))
  return {words,groups:Object.fromEntries(Object.keys(words).map(id=>[id,{id,wordIds:[id],manual:false,createdAt:1}])),synonymSets:{s:{id:'s',name:'平静',notes:'keep',wordIds:['calm','serene','unagitated'],createdAt:1}},stats:{},settings:{threshold:.7,dictProviders:[],synonymMode:'offline'},learning:{enabled:false,addCount:0,traces:[]},activity:{}}
}

test('one lookup plans both relation types without mutating existing words; offline makes no API call', async()=>{
 const original=globalThis.fetch, requests:string[]=[]
 globalThis.fetch=(async input=>{const url=String(input);requests.push(url);assert.match(url,/^\/wordnet\/t.json$/);return new Response(await readFile(new URL('../public'+url,import.meta.url)))}) as typeof fetch
 try {
   const state=fixture(), before=structuredClone(state)
   const plan=await planEntry({text:'tranquil'},state,new AbortController().signal)
   assert.equal(plan.shape[0].id,'tranquill');assert.equal(plan.near[0].groupId,'s')
   assert.deepEqual(new Set(plan.near[0].ids),new Set(['calm','serene','unagitated']))
   assert.deepEqual(state,before);assert.ok(!requests.some(url=>url.startsWith('/fwd')))
 } finally { globalThis.fetch=original }
})

test('online verification can form a smaller relation without changing an existing group',async()=>{
 const original=globalThis.fetch,state=fixture();state.settings.synonymMode='verified'
 try {
   globalThis.fetch=(async()=>new Response(JSON.stringify([{word:'calm'}]))) as typeof fetch
   const verified = await planEntry({text:'tranquil'},state,new AbortController().signal)
   assert.deepEqual(verified.near.map(option => [option.groupId, option.ids]), [[undefined, ['calm']]])
   assert.deepEqual(state.synonymSets.s.wordIds, ['calm', 'serene', 'unagitated'])
   globalThis.fetch=(async()=>new Response('unavailable',{status:503})) as typeof fetch
   const failed=await planEntry({text:'tranquil'},state,new AbortController().signal)
   assert.equal(failed.near.length,0);assert.equal(failed.shape[0].id,'tranquill');assert.equal(failed.nearIssue,'verify')
 } finally {globalThis.fetch=original}
})

test('successive entries create both relations in either order at the default threshold', async t => {
 const words = {
   lethal: {text:'lethal', phonetic:'/ˈliːθ(ə)l/', gloss:'致命的'},
   leather: {text:'leather', phonetic:'/ˈleðə(r)/', gloss:'皮革'},
   fatal: {text:'fatal', phonetic:'/ˈfeɪt(ə)l/', gloss:'致命的；灾难性的'},
 }
 t.mock.method(globalThis, 'fetch', async (input: string) => {
   assert.match(input, /^\/wordnet\/[fl]\.json$/)
   return new Response(await readFile(new URL('../public'+input, import.meta.url)))
 })
 const signal = new AbortController().signal
 for (const order of [
   ['lethal','leather','fatal'], ['lethal','fatal','leather'],
   ['leather','lethal','fatal'], ['leather','fatal','lethal'],
   ['fatal','lethal','leather'], ['fatal','leather','lethal'],
 ] as const) {
   let state: LibraryState = {...fixture(),words:{},groups:{},synonymSets:{}}
   for (const id of order) {
     const input = {...words[id],meanings:[],source:'api' as const}
     const plan = await planEntry(input,state,signal)
     assert.equal(isTie(plan.shape),false)
     insertPlanned(state, { input, plan, shapeId: plan.shape[0]?.id ?? '', id, now: 1, date: '2026-11-13' })
     state = reconcileRelations(state)
   }
   const view = deriveManagementView(state)
   assert.deepEqual(view.cards.map(card=>card.kind).sort(),['shape','synonym'])
   const [shape, synonym] = view.relations.lethal
   assert.equal(shape.kind, 'shape')
   assert.equal(synonym.kind, 'synonym')
   assert.ok(view.relations.leather.includes(shape))
   assert.ok(view.relations.fatal.includes(synonym))
   assert.match(Object.values(state.synonymSets)[0].provenance!,/00996879-a~00997235-s/)
 }
 assert.ok(similarityScore(prepareSpelling({text:'lethal'}), prepareSpelling({text:'leather'})) >= .7)
 assert.ok(similarityScore(prepareSpelling({text:'lethal'}), prepareSpelling({text:'leather'})) < .8)
 assert.ok(similarityScore(prepareSpelling({text:'lethal'}), prepareSpelling({text:'fatal'})) < .7)
})

test('a new sense may reuse a member from an incompatible existing group',async()=>{
 const state=fixture();state.synonymSets={other:{id:'other',name:'manual',notes:'keep',wordIds:['calm','balm'],createdAt:1}}
 const plan=await planEntry({text:'tranquil'},state,new AbortController().signal)
 assert.ok(plan.near.every(option=>!option.groupId))
 assert.ok(plan.near.some(option=>option.ids.includes('calm')))
 insertPlanned(state, { input: {text:'tranquil',gloss:'宁静的',meanings:[],source:'api'}, plan, shapeId: '', id: 'tranquil', now: 10, date: '2026-11-15' })
 assert.deepEqual(state.synonymSets.other.wordIds,['calm','balm'])
 assert.equal(isTie([{score:.9},{score:.87}]),true);assert.equal(isTie([{score:.9},{score:.7}]),false)
 const controller=new AbortController();controller.abort()
 await assert.rejects(planEntry({text:'tranquil'},state,controller.signal))
})

test('one entry joins all compatible groups and creates separate groups for uncovered senses', async t => {
 const terms = ['bank', 'depository', 'banking concern', 'riverbank', 'riverside', 'rely', 'depend']
 const words = Object.fromEntries(terms.slice(1).map(text => [text, {id:text,text,gloss:text,meanings:[],groupId:text,addedAt:1,source:'manual' as const}]))
 const state: LibraryState = {...fixture(), words, groups:Object.fromEntries(Object.keys(words).map(id => [id,{id,wordIds:[id],manual:false,createdAt:1}])), synonymSets:{
   money:{id:'money',name:'金融机构',notes:'原笔记',wordIds:['depository','banking concern'],createdAt:1},
   river:{id:'river',name:'河岸',notes:'河流',wordIds:['riverbank','riverside'],createdAt:2},
   another:{id:'another',name:'金融服务',notes:'另一组笔记',wordIds:['depository','banking concern'],createdAt:3},
 }}
 const senses = {
   finance:{id:'finance',definition:'a financial institution',terms:terms.slice(0,3)},
   land:{id:'land',definition:'land beside a river',terms:['bank','riverbank','riverside']},
   trust:{id:'trust',definition:'have confidence in',terms:['bank','rely']},
   count:{id:'count',definition:'depend on something',terms:['bank','depend']},
   repeated:{id:'repeated',definition:'depend on something',terms:['bank','depend']},
 }
 t.mock.method(globalThis, 'fetch', async (url: string) => {
   assert.equal(url, '/wordnet/b.json')
   return Response.json({lookup:{bank:Object.keys(senses)}, senses})
 })
 const input = {text:'bank',gloss:'银行；岸；依靠',meanings:[],source:'api' as const}
 const plan = await planEntry(input,state,new AbortController().signal)
 assert.equal(plan.near.length,5)
 insertPlanned(state, { input, plan, shapeId: '', id: 'bank', now: 10, date: '2026-11-15' })
 const saved = reconcileRelations(state)
 assert.deepEqual(saved.synonymSets.money.wordIds,['depository','banking concern','bank'])
 assert.deepEqual(saved.synonymSets.river.wordIds,['riverbank','riverside','bank'])
 assert.deepEqual(saved.synonymSets.another.wordIds,['depository','banking concern','bank'])
 assert.deepEqual(saved.synonymSets['near-bank'].wordIds,['rely','bank'])
 assert.deepEqual(saved.synonymSets['near-bank-2'].wordIds,['depend','bank'])
 assert.equal(saved.synonymSets.money.notes,'原笔记')
 assert.equal(saved.activity['2026-11-15'].added,1)
 assert.equal(deriveManagementView(saved).relations.bank.filter(group => group.kind === 'synonym').length,5)
})

test('verified mode skips the network when the library has no offline candidate', async t => {
 const state=fixture();state.settings.synonymMode='verified'
 state.words={balm:state.words.balm};state.groups={balm:state.groups.balm};state.synonymSets={}
 const requests:string[]=[]
 t.mock.method(globalThis,'fetch',async (input:string)=>{
   requests.push(input)
   if(input.startsWith('/fwd'))return new Response('[]')
   return new Response(await readFile(new URL('../public'+input,import.meta.url)))
 })
 const plan=await planEntry({text:'tranquil'},state,new AbortController().signal)
 assert.equal(plan.near.length,0);assert.equal(plan.nearIssue,undefined)
 // The shard may already be cached by earlier tests; the API must never be asked.
 assert.ok(!requests.some(url=>url.startsWith('/fwd')))
})

test('prefetch and planning share eligibility for the batch synonym source', async () => {
  const state = fixture()
  state.settings.synonymMode = 'verified'
  const verified: string[] = []
  const evidence = {
    lookup: async () => [{ id: 'demo', pos: 'adj', definition: 'at ease', terms: ['tranquil', 'contented'] }],
    verify: async (word: string) => { verified.push(word); return new Set(['contented']) },
  }
  const signal = new AbortController().signal
  await createEntryPrefetch(state, evidence, [], signal)('tranquil')
  assert.deepEqual((await createEntryPlanner(state, signal, evidence).planEntry({ text: 'tranquil' })).near, [])
  assert.deepEqual(verified, [])

  await createEntryPrefetch(state, evidence, ['contented'], signal)('tranquil')
  assert.deepEqual(verified, ['tranquil'])
  state.words.calm = { ...state.words.calm, text: 'contented' }
  const plan = await createEntryPlanner(state, signal, evidence).planEntry({ text: 'tranquil' })
  assert.deepEqual(plan.near.map(option => option.ids), [['calm']])
})
