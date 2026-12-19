import { RELATION_KINDS, type GroupKind, type GroupRef, type LibrarySnapshot, type WordSnapshot } from '../types'
import { relationTable, sameGroup, type RelationData } from './relations'
import { prepareSpelling, similarityScore } from './similarity'
import { groupTitle, RELATION_LABELS, userNotes } from './groupNames'

export type RelationFilter = GroupRef['kind']
export const RELATION_FILTERS = Object.freeze(Object.keys(RELATION_LABELS) as RelationFilter[])
// An empty selection means unrestricted. Selecting every kind returns to that same state.
export type ManagementFilters = readonly RelationFilter[]
const timeOrders = Object.freeze(['newest', 'oldest'] as const)
const listOrders = Object.freeze([...timeOrders, 'az', 'za'] as const)
export type ManagementSort = (typeof listOrders)[number]

/** Card view supports time order only, including when reached from a list membership link. */
export function managementOrder(view: 'cards' | 'list' = 'cards', requested?: string) {
  const options = view === 'cards' ? timeOrders : listOrders
  const sort = options.find(value => value === requested) ?? options[0]
  return { view, sort, options }
}

export type WordLocation = { id: string; group?: GroupRef }
export type ManagementPageRequest = number | WordLocation | { group: GroupRef; fallback: number }

const PAGE_SIZE = 60

export function pageContaining(index: number) {
  return Math.max(0, Math.floor(index / PAGE_SIZE))
}

/** Searches can stay mounted while a later edit or import shortens the result list. */
export function managementPage<T>(rows: readonly T[], requested: number) {
  const pages = Math.ceil(rows.length / PAGE_SIZE)
  const page = Math.min(Math.max(0, requested), pageContaining(rows.length - 1))
  const start = page * PAGE_SIZE
  return { page, pages, items: rows.slice(start, start + PAGE_SIZE) }
}

export interface WordRelations {
  shapeId?: string
  synonymIds: string[]
  customId?: string
  isolated: boolean
}

export interface ManagementCard {
  id: string
  kind: RelationFilter
  name: string
  notes?: string
  words: WordSnapshot[]
  latestAddedAt: number
}

export interface ManagementView {
  words: readonly WordSnapshot[]
  relations: Record<string, WordRelations>
  cards: ManagementCard[]
}

function latestAddedAt(words: WordSnapshot[]): number {
  return words.reduce((latest, word) => Math.max(latest, word.addedAt), -Infinity)
}

export function deriveManagementView(state: RelationData): ManagementView {
  const allWords = Object.values(state.words)
  const relations: Record<string, WordRelations> = Object.fromEntries(
    allWords.map(word => [word.id, { isolated: true, synonymIds: [] }]),
  )
  const cards: ManagementCard[] = []
  for (const kind of RELATION_KINDS) {
    for (const group of Object.values(relationTable(state, kind))) {
      const words = group.wordIds.map(id => state.words[id]).filter(Boolean)
      if (words.length < 2) continue
      for (const word of words) {
        const relation = relations[word.id]
        relation.isolated = false
        if (kind === 'shape') relation.shapeId = group.id
        else if (kind === 'synonym') relation.synonymIds.push(group.id)
        else relation.customId = group.id
      }
      const id = group.id
      cards.push({
        id, kind, words, name: groupTitle(state, { kind, id }), latestAddedAt: latestAddedAt(words),
        ...(kind === 'shape' ? {} : { notes: userNotes(group.notes ?? '') }),
      })
    }
  }
  for (const word of allWords) {
    if (!relations[word.id]?.isolated) continue
    cards.push({ id: word.id, kind: 'isolated', name: word.text, words: [word], latestAddedAt: word.addedAt })
  }
  return { words: allWords, relations, cards }
}

/** A user toggle can narrow the view. A drop or detach may only reveal more cards. */
export function changeFilters(
  filters: ManagementFilters, kind?: RelationFilter, intent: 'toggle' | 'reveal' = 'toggle',
): ManagementFilters {
  if (!kind) return []
  if (intent === 'reveal' && (!filters.length || filters.includes(kind))) return filters
  if (filters.includes(kind)) return filters.filter(selected => selected !== kind)
  return filters.length + 1 === RELATION_FILTERS.length ? [] : [...filters, kind]
}

// Card titles and picker text ignore case and accents. List and search ordering
// use full locale sensitivity, including the existing ID tie-breakers.
const compareLabels = new Intl.Collator(undefined, { sensitivity: 'base' }).compare

export function sortManagementCards(cards: ManagementCard[], sort: ManagementSort, filters: ManagementFilters = []): ManagementCard[] {
  const visible = filters.length ? cards.filter(card => filters.includes(card.kind)) : [...cards]
  return visible.sort((a, b) => {
    if (sort === 'az' || sort === 'za') {
      const result = compareLabels(a.name, b.name)
      return (sort === 'az' ? result : -result) || a.id.localeCompare(b.id)
    }
    return (sort === 'newest' ? b.latestAddedAt - a.latestAddedAt : a.latestAddedAt - b.latestAddedAt) || a.id.localeCompare(b.id)
  })
}

export function managementWords(cards: ManagementCard[], sort: ManagementSort): WordSnapshot[] {
  const unique = new Map<string, WordSnapshot>()
  for (const card of cards) {
    for (const word of card.words) unique.set(word.id, word)
  }
  return [...unique.values()].sort((a, b) => {
    if (sort === 'az' || sort === 'za') return (sort === 'az' ? 1 : -1) * a.text.localeCompare(b.text) || a.id.localeCompare(b.id)
    return (sort === 'newest' ? b.addedAt - a.addedAt : a.addedAt - b.addedAt) || a.id.localeCompare(b.id)
  })
}

/** Resolve a one-shot location against the same ordered rows used to render the page. */
export function managementListing(
  rows: { view: 'cards'; items: ManagementCard[] } | { view: 'list'; items: WordSnapshot[] },
  request: ManagementPageRequest,
) {
  let page: number
  let locate: WordLocation | undefined
  if (typeof request === 'number') page = request
  else if ('fallback' in request) {
    const index = rows.view === 'cards' ? rows.items.findIndex(card => sameGroup(card, request.group)) : -1
    page = index < 0 ? request.fallback : pageContaining(index)
  } else {
    const { id, group } = request
    const index = rows.view === 'list'
      ? rows.items.findIndex(word => word.id === id)
      : rows.items.findIndex(card =>
        (!group || sameGroup(card, group)) && card.words.some(word => word.id === id))
    const card = rows.view === 'cards' ? rows.items[index] : undefined
    locate = { id, group: card ? { kind: card.kind, id: card.id } : undefined }
    page = pageContaining(index)
  }
  return rows.view === 'cards'
    ? { view: rows.view, locate, ...managementPage(rows.items, page) } as const
    : { view: rows.view, locate, ...managementPage(rows.items, page) } as const
}

// The first membership is the default editor target. Keep every synonym link,
// but show the synonym badge only once, including in candidate rows.
export function memberGroups(relation?: WordRelations) {
  const refs: { kind: GroupKind; id: string }[] = []
  if (relation?.shapeId) refs.push({ kind: 'shape', id: relation.shapeId })
  for (const id of relation?.synonymIds ?? []) refs.push({ kind: 'synonym', id })
  if (relation?.customId) refs.push({ kind: 'custom', id: relation.customId })
  return refs
}

export function membershipsOf(relation?: WordRelations): GroupKind[] {
  return [...new Set(memberGroups(relation).map(ref => ref.kind))]
}

const CANDIDATE_LIMIT = 80

/** Picker search includes pronunciation. Only shape groups prioritize spelling neighbours. */
export function memberCandidates(
  words: LibrarySnapshot['words'], selected: WordSnapshot[], kind: GroupKind, threshold: number, query: string,
): WordSnapshot[] {
  const excluded = new Set(selected.map(word => word.id))
  const needle = query.trim().toLocaleLowerCase()
  const matching = Object.values(words).filter(word => !excluded.has(word.id) &&
    (!needle || `${word.text} ${word.gloss} ${word.phonetic ?? ''}`.toLocaleLowerCase().includes(needle)))
  const scores = new Map<string, number>()
  if (kind === 'shape' && selected.length) {
    const members = selected.map(prepareSpelling)
    for (const word of matching) {
      const spelling = prepareSpelling(word)
      let best = 0
      for (const member of members) {
        best = Math.max(best, similarityScore(spelling, member, Math.max(best, threshold - .1)))
        if (best === 1) break
      }
      if (best) scores.set(word.id, best)
    }
  }
  return matching.sort((a, b) => (scores.get(b.id) ?? 0) - (scores.get(a.id) ?? 0) ||
    compareLabels(a.text, b.text)).slice(0, CANDIDATE_LIMIT)
}

// Build only while a query is active. Normalise group names and glosses once
// per library snapshot, preserving the original substring and sort semantics.
export function createManagementSearch(view: ManagementView) {
  const namesByWord = new Map<string, string>()
  for (const card of view.cards) {
    if (card.kind === 'isolated') continue
    for (const word of card.words) namesByWord.set(word.id, (namesByWord.get(word.id) ?? '') + ' ' + card.name)
  }
  const rows = view.words.map(word => ({
    word,
    text: `${word.text} ${word.gloss} ${word.meanings.map(m => `${m.en} ${m.zh ?? ''}`).join(' ')} ${namesByWord.get(word.id) ?? ''}`.toLocaleLowerCase(),
  }))
  return (query: string): WordSnapshot[] => {
    const q = query.trim().toLocaleLowerCase()
    if (!q) return []
    return rows.filter(row => row.text.includes(q)).map(row => row.word)
      .sort((a, b) => a.text.localeCompare(b.text))
  }
}
