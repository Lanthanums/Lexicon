import assert from 'node:assert/strict'
import { test } from 'node:test'
import { RELATION_KINDS, type LibraryState } from '../src/types/index'
import { RELATION_LABELS } from '../src/lib/groupNames'
import { dropKindAt } from '../src/lib/grouping'
import { type ManagementFilters, changeFilters, RELATION_FILTERS, managementPage, pageContaining, membershipsOf, createMemberSearch, deriveManagementView, managementOrder, managementListing, sortManagementCards, managementWords, createManagementSearch } from '../src/lib/managementView'

test('drop zones and filters share stable relation order independent of the label table', () => {
  assert.deepEqual(RELATION_FILTERS, [...RELATION_KINDS, 'isolated'])
  for (const rules of [RELATION_KINDS, RELATION_FILTERS, RELATION_LABELS]) {
    assert.ok(Object.isFrozen(rules))
  }
  assert.deepEqual([0, 0.5, 1].map(x => dropKindAt(x, null)), RELATION_KINDS)
})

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
  assert.deepEqual(view.relations.a.map(group => group.id), ['shape', 'syn'])
  assert.deepEqual(view.relations.c, [])
  for (const [index, link] of view.relations.a.entries()) {
    assert.equal(link, view.relations.b[index])
    assert.ok(Object.isFrozen(link))
    assert.equal(link.name, view.cards.find(card => card.kind === link.kind && card.id === link.id)?.name)
  }
  assert.equal(view.cards.length, 3)
})

test('one ordered set of live members supplies both the heading and the card body', () => {
  const copy = structuredClone(state)
  copy.groups.shape.wordIds = ['b', 'removed', 'a']
  copy.synonymSets.syn.notes = 'private notes'
  const view = deriveManagementView(copy)
  const shape = view.cards.find(card => card.kind === 'shape')!
  const synonym = view.cards.find(card => card.kind === 'synonym')!
  assert.deepEqual(shape.words.map(word => word.text), ['adopt', 'adapt'])
  assert.equal(shape.name, '形近组 · adopt / adapt')
  assert.equal(shape.heading, '')
  assert.equal(synonym.heading, '改变')
  assert.equal('notes' in synonym, false)
  assert.equal(copy.synonymSets.syn.notes, 'private notes')
  assert.equal(view.cards.find(card => card.kind === 'isolated')?.heading, '')
  copy.synonymSets.syn.nameSource = 'auto'
  assert.equal(deriveManagementView(copy).cards.find(card => card.kind === 'synonym')?.heading, '')
})

test('filters include every selected relationship and never label dual members isolated', () => {
  const view = deriveManagementView(state)
  assert.deepEqual(sortManagementCards(view.cards, 'newest', ['synonym']).map(c => c.id), ['syn'])
  assert.deepEqual(sortManagementCards(view.cards, 'newest', ['isolated']).flatMap(c => c.words.map(w => w.id)), ['c'])
})

test('filters have one unrestricted state and revealing a drop never hides existing results', () => {
  const { cards } = deriveManagementView(state)
  const kinds = RELATION_FILTERS
  assert.deepEqual([...kinds], ['shape', 'synonym', 'custom', 'isolated'])
  for (let mask = 0; mask < (1 << kinds.length) - 1; mask++) {
    const initial: ManagementFilters = kinds.filter((_, i) => mask & (1 << i))
    const visible = initial.length ? initial : kinds
    assert.deepEqual(changeFilters(initial), [])
    if (!initial.length) assert.equal(changeFilters(initial), initial, 'reuse the current unrestricted ordering')
    for (const kind of kinds) {
      const toggled = changeFilters(initial, kind)
      const revealed = changeFilters(initial, kind, 'reveal')
      const expectedToggle = kinds.filter(k => initial.includes(k) !== (kind === k))
      const expectedReveal = kinds.filter(k => visible.includes(k) || kind === k)
      for (const [actual, expected] of [[toggled, expectedToggle], [revealed, expectedReveal]]) {
        assert.deepEqual(new Set(actual), new Set(expected.length === kinds.length ? [] : expected))
        assert.deepEqual(sortManagementCards(cards, 'newest', actual),
          sortManagementCards(cards.filter(card => !expected.length || expected.includes(card.kind)), 'newest'))
      }
    }
  }
})

test('view and order remain compatible for toolbar changes and locating a group', () => {
  const cards = managementOrder()
  assert.deepEqual(cards.options, ['newest', 'oldest'])
  assert.equal(cards.sort, 'newest')
  assert.deepEqual(managementOrder('list', 'az').options, ['newest', 'oldest', 'az', 'za'])
  for (const sort of managementOrder('list').options) {
    assert.equal(managementOrder('list', sort).sort, sort)
    assert.equal(managementOrder('cards', sort).sort, sort === 'oldest' ? 'oldest' : 'newest')
  }
  assert.deepEqual(managementOrder('cards', 'unknown'), cards)
})

test('a list can skip singleton backing groups and defer isolated cards until the first card read', () => {
  const input = structuredClone(state)
  let titles = 0, memberships = 0
  const word = input.words.c
  const text = word.text
  Object.defineProperty(word, 'text', { get() { titles++; return text } })
  Object.defineProperty(input.groups.single.wordIds, 0, { get() { memberships++; return 'c' } })

  const view = deriveManagementView(input)
  assert.deepEqual(managementWords(view, 'newest').map(w => w.id), ['c', 'b', 'a'])
  assert.equal(memberships, 0)
  assert.equal(titles, 0)
  const cards = view.cards
  assert.deepEqual(cards.map(card => card.id), ['shape', 'syn', 'c'])
  assert.equal(cards[2].name, text)
  assert.equal(view.cards, cards)
  assert.equal(titles, 1)
})

test('list order uses the membership index without sorting or walking unrelated cards', () => {
  const view = deriveManagementView(state)
  const indexed = { ...view, get cards(): never { throw new Error('unexpected card traversal') } }
  for (let mask = 0; mask < 1 << RELATION_FILTERS.length; mask++) {
    const filters = RELATION_FILTERS.filter((_, bit) => mask & (1 << bit))
    const expected = sortManagementCards(view.cards, 'newest', filters).flatMap(c => c.words.map(w => w.id))
    const ids = managementWords(indexed, 'newest', filters).map(w => w.id)
    assert.deepEqual(ids, ['c', 'b', 'a'].filter(id => expected.includes(id)))
  }
  assert.deepEqual(view.words.map(w => w.id), ['a', 'b', 'c'])
})

test('ties in both the word key and locale-equivalent IDs keep the first matching card order', () => {
  const [a, b] = ['é', 'e\u0301']
  assert.equal(a.localeCompare(b), 0)
  const words = Object.fromEntries([a, b].map(id => [id, { ...state.words.a, id, text: 'equal' }]))
  const shape = { ...state.groups.shape, id: 'b', wordIds: [a, b] }
  const synonym = { ...state.synonymSets.syn, id: 'a', wordIds: [b, a] }
  const view = deriveManagementView({ words, groups: { b: shape }, synonymSets: { a: synonym } })
  for (const order of ['oldest', 'newest', 'az', 'za'] as const) {
    for (const filters of [[], ['shape'], ['synonym'], ['shape', 'synonym']] as ManagementFilters[]) {
      const cards = sortManagementCards(view.cards, order, filters)
      const ids = cards[0].words.map(w => w.id)
      assert.deepEqual(managementWords(view, order, filters).map(w => w.id), ids)
    }
  }
  assert.deepEqual(view.words.map(w => w.id), [a, b])
})

test('one-shot targets resolve against the rendered rows, distinguishing same IDs in different kinds', () => {
  const view = deriveManagementView(state)
  const shape = view.cards.find(c => c.kind === 'shape')!
  const synonym = { ...view.cards.find(c => c.kind === 'synonym')!, id: shape.id }
  const group = { kind: synonym.kind, id: synonym.id }
  const filler = Array.from({ length: 59 }, (_, i) => ({ ...shape, id: String(i), words: [state.words.c] }))
  const rows = { view: 'cards' as const, items: [shape, ...filler, synonym] }
  const exact = managementListing(rows, { id: 'a', group })
  assert.equal(exact.page, 1)
  assert.deepEqual(exact.items, [synonym])
  assert.deepEqual(exact.locate, { id: 'a', group })
  assert.deepEqual(managementListing(rows, { id: 'a' }).locate?.group, { id: shape.id, kind: 'shape' })
  assert.equal(managementListing(rows, { group, fallback: 0 }).page, 1)
  assert.equal(managementListing(rows, { group: { ...group, id: 'missing' }, fallback: 1 }).page, 1)
  assert.equal(managementListing(rows, 1).locate, undefined)
  const list = managementListing({ view: 'list', items: managementWords(view, 'az') }, { id: 'b' })
  assert.deepEqual(list.locate, { id: 'b', group: undefined })
  assert.equal(list.page, 0)
})

test('card timestamp uses newest member and list A-Z is one row per word', () => {
  const view = deriveManagementView(state)
  assert.equal(view.cards.find(c => c.id === 'shape')?.latestAddedAt, 20)
  assert.deepEqual(managementWords(view, 'az').map(w => w.id), ['a', 'b', 'c'])
})

test('search matches group name, English and Chinese gloss', () => {
  const search = createManagementSearch(deriveManagementView(state))
  assert.deepEqual(search('改变').words.map(w => w.id), ['a', 'b'])
  assert.deepEqual(search('ADO').words.map(w => w.id), ['a', 'b'])
  assert.deepEqual(search('独自').words.map(w => w.id), ['c'])
  assert.equal(search(' ').needle, '')
  assert.deepEqual(search(' ').words, [])
  assert.deepEqual(search('  AdO  ').words, search('ado').words)
  assert.equal(search('  AdO  ').needle, 'ado')
})

test('the first matching link owns navigation even if the word also matches', () => {
  const data = structuredClone(state)
  data.synonymSets.second = { ...data.synonymSets.syn, id: 'second', name: '改变 adapt 示例' }
  data.customSets = { group: { ...data.synonymSets.syn, id: 'group', name: '示例' } }
  const view = deriveManagementView(data)
  const search = createManagementSearch(view)
  const a = data.words.a
  const result = search('示例')
  assert.equal(result.describe(a).target, view.relations.a[2])
  assert.equal(result.describe(a).highlightGroup, true)
  assert.equal(search('改变').describe(a).target?.id, 'syn')
  assert.equal(search('adapt').describe(a).target?.id, 'shape')
  assert.equal(search('adapt').describe(a).highlightGroup, false)
  assert.equal(search('采用').describe(data.words.b).target, undefined)
  assert.equal(search('独自').describe(data.words.c).groupText, '')
  // Repeating a search must not replace the original result's links.
  assert.equal(result.describe(a).target?.id, 'second')
})

test('search normalizes a shared title once and preserves phrases across multiple field boundaries', () => {
  const copy = structuredClone(state)
  copy.words.a.meanings = [{ pos: 'v.', en: 'Change', zh: '转变' }]
  copy.customSets = { theme: { id: 'theme', name: '课文', notes: '', wordIds: ['a', 'b'], createdAt: 1 } }
  const view = deriveManagementView(copy)
  let reads = 0
  const shared = view.relations.a.map(link => ({
    ...link, get name() { reads++; return link.name },
  }))
  const search = createManagementSearch({ ...view, relations: { a: shared, b: shared, c: [] } })
  const ids = (query: string) => search(query).words.map(word => word.id)
  assert.deepEqual(ids('转变  形近组'), ['a'])
  assert.deepEqual(ids('转变 形近组'), [])
  assert.deepEqual(ids('CHANGE 转变  形近组 · adapt / adopt 近义组 · 改变 自定义组 · 课'), ['a'])
  assert.deepEqual(ids('adopt 近义组'), ['a', 'b'])
  assert.deepEqual(ids('改变 自定义组'), ['a', 'b'])
  assert.deepEqual(ids('课文'), ['a', 'b'])
  assert.equal(reads, shared.length)
})

test('member links retain overlapping senses in order, badges collapse only the kind', () => {
  const copy = structuredClone(state)
  copy.synonymSets.second = { ...copy.synonymSets.syn, id: 'second' }
  copy.customSets = { custom: { ...copy.synonymSets.syn, id: 'custom' } }
  const { relations } = deriveManagementView(copy)
  assert.deepEqual(relations.a.map(({ kind, id }) => ({ kind, id })), [
    { kind: 'shape', id: 'shape' }, { kind: 'synonym', id: 'syn' },
    { kind: 'synonym', id: 'second' }, { kind: 'custom', id: 'custom' },
  ])
  assert.deepEqual(membershipsOf(relations.a), ['shape', 'synonym', 'custom'])
  assert.deepEqual(relations.c, [])
  assert.deepEqual(membershipsOf(undefined), [])
})

test('member picker has distinct search and ordering semantics from global search', () => {
  const words: LibraryState['words'] = { ...state.words, c: { ...state.words.c, text: 'aardvark', phonetic: 'ABC' } }
  const find = (kind: 'shape' | 'synonym' | 'custom', query = '') =>
    createMemberSearch(words, [words.a], kind, .7)(query).map(w => w.id)
  assert.deepEqual(find('shape'), ['b', 'c'])
  assert.deepEqual(find('synonym'), ['c', 'b'])
  assert.deepEqual(find('custom', ' 采用 '), ['b'])
  assert.deepEqual(find('custom', 'abC'), ['c'])
  assert.deepEqual(find('custom', '适应'), [])
  assert.deepEqual(find('custom', '改变'), [])
  const many = Object.fromEntries(Array.from({ length: 100 }, (_, i) => [String(i), { ...words.b, id: String(i) }]))
  assert.equal(createMemberSearch(many, [], 'shape', .7)('').length, 80)
})

test('member queries can narrow and widen without ranking the same pool twice or losing hidden hits', () => {
  let prepared = 0
  const selected = { ...state.words.a, get phonetic() { prepared++; return '/word/' } }
  const many = Object.fromEntries(Array.from({ length: 100 }, (_, i) => {
    const id = String(i).padStart(3, '0')
    return [id, { ...state.words.b, id, text: 'word' + id }]
  }))
  const search = createMemberSearch(many, [selected], 'shape', .7)
  const byId = (query: string) => search(query).map(word => word.id)
  assert.deepEqual(byId('word09'), Array.from({ length: 10 }, (_, i) => '09' + i))
  assert.deepEqual(byId('WORD099'), ['099'])
  assert.deepEqual(byId('word001'), ['001'])
  const visible = byId('')
  assert.equal(visible.length, 80)
  assert.ok(!visible.includes('099'))
  assert.deepEqual(byId('099'), ['099'])
  assert.deepEqual(byId('word'), visible)
  search('').pop()
  assert.deepEqual(byId(''), visible)
  assert.equal(prepared, 1)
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
  assert.deepEqual(createMemberSearch(candidates, [], 'synonym', .7)(''), expected)
  assert.deepEqual(sortManagementCards(cards, 'az').map(card => card.name), expected.map(word => word.text))
  const list = deriveManagementView({ words: candidates, groups: {}, synonymSets: {} })
  assert.deepEqual(managementWords(list, 'az'), [...variants].sort((a, b) => a.text.localeCompare(b.text)))
})
