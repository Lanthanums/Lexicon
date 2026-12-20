import {test} from 'node:test'
import assert from 'node:assert/strict'
import {insertPlanned} from '../src/lib/batchEntry'
import {parseEntries} from '../src/lib/entryText'
import type {LibraryState} from '../src/types/index'

const blank=():LibraryState=>({words:{},groups:{},synonymSets:{},stats:{},customSets:{},settings:{threshold:.7,dictProviders:[]},learning:{enabled:true,addCount:49,traces:[]},activity:{}})
test('batch parser accepts semicolons, normalizes and deduplicates, and keeps invalid entries explicit',()=>{
  assert.deepEqual(parseEntries(' Effluent;affluent；effulgent;EFFLUENT;;\nnot123; ice cream '),{words:['effluent','affluent','effulgent','ice cream'],invalid:['not123'],repeated:['effluent']})
})
test('staged batch entries can group with an earlier word from the same batch and commit exact counts',()=>{
  const s: Parameters<typeof insertPlanned>[0] = {
    words: {}, groups: {}, synonymSets: {}, activity: {}, learning: { enabled: true, addCount: 49 },
  }
  const plan = { shape: [], near: [] }
  insertPlanned(s, { input: {text:'effluent',gloss:'流出的',meanings:[],source:'manual'}, plan, shapeId: '', id: 'a', now: 100, date: '2026-10-29' })
  insertPlanned(s, { input: {text:'affluent',gloss:'富裕的',meanings:[],source:'manual'}, plan, shapeId: 'single-a', id: 'b', now: 101, date: '2026-10-29' })
  assert.deepEqual(s.groups['single-a'].wordIds,['a','b'])
  assert.equal(s.activity['2026-10-29'].added,2);assert.equal(s.learning.addCount,51)
  const duplicate=insertPlanned(s, { input: {text:'affluent',gloss:'保留原义',meanings:[],source:'manual'}, plan, shapeId: '', id: 'c', now: 102, date: '2026-10-29' })
  assert.equal(duplicate.duplicate,true);assert.equal(s.words.b.gloss,'富裕的');assert.equal(s.activity['2026-10-29'].added,2)
})

test('pasted lines normalize fullwidth letters, apostrophes and spaces; huge terms are flagged', () => {
  const oversized = 'a'.repeat(20000)
  assert.deepEqual(parseEntries(`ＣＡＮ’Ｔ\rice   cream\r\ncan't；well-known;bad -;${oversized}`), {
    words: ["can't", 'ice cream', 'well-known'], invalid: ['bad -', oversized], repeated: ["can't"],
  })
})

test('an old spelling variant is detected without replacing its record', () => {
  const s = blank()
  const plan = { shape: [], near: [] }
  insertPlanned(s, { input: { text: 'CAN’T', gloss: '原义', meanings: [], source: 'manual' }, plan, shapeId: '', id: 'old', now: 1, date: '2026-11-13' })
  const result = insertPlanned(s, { input: { text: "can't", gloss: '新义', meanings: [], source: 'manual' }, plan, shapeId: '', id: 'new', now: 2, date: '2026-11-13' })
  assert.equal(result.id, 'old')
  assert.equal(result.duplicate, true)
  assert.equal(s.words.old.gloss, '原义')
  assert.equal(s.words.new, undefined)
})
