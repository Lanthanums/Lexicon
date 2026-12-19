import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { LibraryState } from '../src/types/index'
import { type ManagementFilters, changeFilters, RELATION_FILTERS, managementPage, pageContaining, memberGroups, membershipsOf, memberCandidates, deriveManagementView, sortManagementCards, filterManagementCards, managementWords, createManagementSearch } from '../src/lib/managementView'

const state: LibraryState = {
  words: {
    a: { id: 'a', text: 'adapt', gloss: '适应', meanings: [], groupId: 'shape', addedAt: 10, source: 'manual' },
    b: { id: 'b', text: 'adopt', gloss: '采用', meanings: [], groupId: 'shape', addedAt: 20, source: 'manual' },
    c: { id: 'c', text: 'alone', gloss: '独自', meanings: [], groupId: 'single', addedAt: 30, source: 'manual' },
  },
  groups: {
    shape: { id: 'shape', kind: 'single', wordIds: ['a', 'b'], manual: true, createdAt: 1 },
    single: { id: 'single', kind: 'confusable', wordIds: ['c'], manual: true, createdAt: 1 },
  },
  synonymSets: { syn: { id: 'syn', name: '改变', notes: '', wordIds: ['a', 'b'], createdAt: 1 } },
  stats: {}, settings: { threshold: 0.7, dictProviders: [] }, learning: { enabled: true, addCount: 0, traces: [] }, activity: {},
}

test('valid member counts derive both relationships without relying on legacy kind', () => {
  const view = deriveManagementView(state)
  assert.equal(view.relations.a.shapeId, 'shape')
  assert.deepEqual(view.relations.a.synonymIds, ['syn'])
  assert.equal(view.relations.a.isolated, false)
  assert.equal(view.relations.c.isolated, true)
  assert.equal(view.cards.length, 3)
})

test('filters include every selected relationship and never label dual members isolated', () => {
  const view = deriveManagementView(state)
  assert.deepEqual(filterManagementCards(view.cards, ['synonym']).map(c => c.id), ['syn'])
  assert.deepEqual(filterManagementCards(view.cards, ['isolated']).flatMap(c => c.words.map(w => w.id)), ['c'])
})

test('filters have one unrestricted state and revealing a drop never hides existing results', () => {
  const { cards } = deriveManagementView(state)
  const kinds = RELATION_FILTERS
  assert.deepEqual([...kinds], ['shape', 'synonym', 'custom', 'isolated'])
  for (let mask = 0; mask < (1 << kinds.length) - 1; mask++) {
    const initial: ManagementFilters = kinds.filter((_, i) => mask & (1 << i))
    const visible = initial.length ? initial : kinds
    assert.deepEqual(changeFilters(initial), [])
    for (const kind of kinds) {
      const toggled = changeFilters(initial, kind)
      const revealed = changeFilters(initial, kind, 'reveal')
      const expectedToggle = kinds.filter(k => initial.includes(k) !== (kind === k))
      const expectedReveal = kinds.filter(k => visible.includes(k) || kind === k)
      for (const [actual, expected] of [[toggled, expectedToggle], [revealed, expectedReveal]]) {
        assert.deepEqual(new Set(actual), new Set(expected.length === kinds.length ? [] : expected))
        assert.deepEqual(filterManagementCards(cards, actual),
          cards.filter(card => !expected.length || expected.includes(card.kind)))
      }
    }
  }
})

test('card timestamp uses newest member and list A-Z is one row per word', () => {
  const view = deriveManagementView(state)
  assert.equal(view.cards.find(c => c.id === 'shape')?.latestAddedAt, 20)
  assert.deepEqual(managementWords(view.cards, 'az').map(w => w.id), ['a', 'b', 'c'])
})

test('search matches group name, English and Chinese gloss', () => {
  const search = createManagementSearch(deriveManagementView(state))
  assert.deepEqual(search('改变').map(w => w.id), ['a', 'b'])
  assert.deepEqual(search('ADO').map(w => w.id), ['a', 'b'])
  assert.deepEqual(search('独自').map(w => w.id), ['c'])
  assert.deepEqual(search(' '), [])
})

test('member links retain overlapping senses in order, badges collapse only the kind', () => {
  const copy = structuredClone(state)
  copy.synonymSets.second = { ...copy.synonymSets.syn, id: 'second' }
  copy.customSets = { custom: { ...copy.synonymSets.syn, id: 'custom' } }
  const { relations } = deriveManagementView(copy)
  assert.deepEqual(memberGroups(relations.a), [
    { kind: 'shape', id: 'shape' }, { kind: 'synonym', id: 'syn' },
    { kind: 'synonym', id: 'second' }, { kind: 'custom', id: 'custom' },
  ])
  assert.deepEqual(membershipsOf(relations.a), ['shape', 'synonym', 'custom'])
  assert.deepEqual(memberGroups(relations.c), [])
  assert.deepEqual(membershipsOf(undefined), [])
})

test('member picker has distinct search and ordering semantics from global search', () => {
  const words: LibraryState['words'] = { ...state.words, c: { ...state.words.c, text: 'aardvark', phonetic: 'ABC' } }
  const find = (kind: 'shape' | 'synonym' | 'custom', query = '') =>
    memberCandidates(words, [words.a], kind, .7, query).map(w => w.id)
  assert.deepEqual(find('shape'), ['b', 'c'])
  assert.deepEqual(find('synonym'), ['c', 'b'])
  assert.deepEqual(find('custom', ' 采用 '), ['b'])
  assert.deepEqual(find('custom', 'abC'), ['c'])
  assert.deepEqual(find('custom', '适应'), [])
  assert.deepEqual(find('custom', '改变'), [])
  const many = Object.fromEntries(Array.from({ length: 100 }, (_, i) => [String(i), { ...words.b, id: String(i) }]))
  assert.equal(memberCandidates(many, [], 'shape', .7, '').length, 80)
})

test('management pages keep valid boundaries for cards, unique words and retained searches', () => {
  const rows = Array.from({ length: 121 }, (_, index) => index)
  const full = managementPage(rows, 1)
  assert.deepEqual(full, { page: 1, pages: 3, items: rows.slice(60, 120) })
  assert.deepEqual(managementPage(rows, 10), { page: 2, pages: 3, items: [120] })
  assert.deepEqual(managementPage(rows.slice(0, 2), 2), { page: 0, pages: 1, items: [0, 1] })
  assert.deepEqual(managementPage([], 2), { page: 0, pages: 0, items: [] })
  for (const index of rows) assert.ok(managementPage(rows, pageContaining(index)).items.includes(index))
  assert.equal(pageContaining(-1), 0)
})

test('titles and candidate text ignore case and accents while word rows keep their previous locale order', () => {
  const { groups, words, synonymSets } = state
  const view = deriveManagementView({ words, groups, synonymSets })
  assert.deepEqual(view.words, Object.values(words))
  const examples = ['Zed', 'éclair', 'eclair', 'Eclair', 'a', 'A', '阿']
  const variants = examples.map((text, index) => ({ ...words.a, id: String(index), text }))
  const cards = variants.map(word => ({ ...view.cards[0], id: word.id, name: word.text, words: [word] }))
  const oldOrder = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: 'base' })
  const expected = [...variants].sort((a, b) => oldOrder(a.text, b.text))
  const candidates = Object.fromEntries(variants.map(word => [word.id, word]))
  assert.deepEqual(memberCandidates(candidates, [], 'synonym', .7, ''), expected)
  assert.deepEqual(sortManagementCards(cards, 'az').map(card => card.name), expected.map(word => word.text))
  assert.deepEqual(managementWords(cards, 'az'), [...variants].sort((a, b) => a.text.localeCompare(b.text)))
})
