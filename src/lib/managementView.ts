import { RELATION_KINDS, type GroupKind, type GroupRef, type LibrarySnapshot, type WordSnapshot } from '../types'
import { memberWords, relationTable, sameGroup, type RelationData } from './relations'
import { createDropPreview } from './grouping'
import { prepareSpelling, similarityScore } from './similarity'
import { cardHeading, groupTitle } from './groupNames'

export type RelationFilter = GroupRef['kind']
export const RELATION_FILTERS = Object.freeze([...RELATION_KINDS, 'isolated'] as const)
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

export function groupKey(ref: GroupRef) {
  return ref.kind + ':' + ref.id
}

interface GroupLink {
  readonly kind: GroupKind
  readonly id: string
  readonly name: string
}

export interface ManagementCard {
  id: string
  kind: RelationFilter
  name: string
  heading: string
  words: WordSnapshot[]
  latestAddedAt: number
}

export interface ManagementView {
  words: readonly WordSnapshot[]
  relations: Readonly<Record<string, readonly GroupLink[]>>
  readonly cards: ManagementCard[]
  previewDrop: ReturnType<typeof createDropPreview>
}

function latestAddedAt(words: WordSnapshot[]): number {
  return words.reduce((latest, word) => Math.max(latest, word.addedAt), -Infinity)
}

export function deriveManagementView(state: RelationData): ManagementView {
  const allWords = Object.values(state.words)
  const relations: Record<string, GroupLink[]> = Object.fromEntries(allWords.map(word => [word.id, []]))
  const cards: ManagementCard[] = []
  for (const kind of RELATION_KINDS) {
    for (const group of Object.values(relationTable(state, kind))) {
      // A singleton cannot supply two live words, regardless of its historical kind.
      if (group.wordIds.length < 2) continue
      const words = memberWords(state.words, group.wordIds)
      if (words.length < 2) continue
      // The first link is the default editor target. Every member shares the same title and identity.
      const { id } = group
      const link = Object.freeze({ id, kind, name: groupTitle(kind, group, words) })
      for (const word of words) relations[word.id].push(link)
      cards.push({
        ...link, words, latestAddedAt: latestAddedAt(words),
        heading: cardHeading(group, link.name),
      })
    }
  }
  // Lists and searches already have one row per word. Only the card view
  // and the rare locale tie in list sorting need isolated cards.
  let complete = false
  return {
    words: allWords,
    relations,
    get cards() {
      if (complete) return cards
      for (const word of allWords) {
        if (relations[word.id].length) continue
        cards.push({ id: word.id, kind: 'isolated', name: word.text, heading: '', words: [word], latestAddedAt: word.addedAt })
      }
      complete = true
      return cards
    },
    previewDrop: createDropPreview(state, relations),
  }
}

/** A user toggle can narrow the view. A drop or detach may only reveal more cards. */
export function changeFilters(
  filters: ManagementFilters, kind?: RelationFilter, intent: 'toggle' | 'reveal' = 'toggle',
): ManagementFilters {
  if (!kind) return filters.length ? [] : filters
  if (intent === 'reveal' && (!filters.length || filters.includes(kind))) return filters
  if (filters.includes(kind)) return filters.filter(selected => selected !== kind)
  return filters.length + 1 === RELATION_FILTERS.length ? [] : [...filters, kind]
}

// Card titles and picker text ignore case and accents. List and search ordering
// use full locale sensitivity, including the existing ID tie-breakers.
const compareLabels = new Intl.Collator(undefined, { sensitivity: 'base' }).compare
const compareWordText = new Intl.Collator().compare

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

// Distinct historical IDs can compare equal in a locale. The old list took the first
// occurrence in sorted cards as the final tie-breaker, after the word key and ID.
function cardPositions(cards: ManagementCard[]) {
  const positions = new Map<string, number>()
  for (const card of cards) {
    for (const { id } of card.words) {
      if (!positions.has(id)) positions.set(id, positions.size)
    }
  }
  return positions
}

export function managementWords(view: ManagementView, sort: ManagementSort, filters: ManagementFilters = []) {
  const visible = filters.length ? view.words.filter(word => {
    const links = view.relations[word.id]
    return links.length ? links.some(link => filters.includes(link.kind)) : filters.includes('isolated')
  }) : [...view.words]

  let positions: Map<string, number> | undefined
  return visible.sort((a, b) => {
    const primary = sort === 'az' || sort === 'za'
      ? (sort === 'az' ? 1 : -1) * compareWordText(a.text, b.text)
      : (sort === 'newest' ? b.addedAt - a.addedAt : a.addedAt - b.addedAt)
    const order = primary || a.id.localeCompare(b.id)
    if (order || a === b) return order
    positions ??= cardPositions(sortManagementCards(view.cards, sort, filters))
    return positions.get(a.id)! - positions.get(b.id)!
  })
}

export type ManagementRows =
  | { view: 'cards'; items: ManagementCard[] }
  | { view: 'list'; items: WordSnapshot[] }

/** Resolve a one-shot location against the same ordered rows used to render the page. */
export function managementListing(rows: ManagementRows, request: ManagementPageRequest) {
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

// Keep overlapping synonym links in the index but show their badge only once.
export function membershipsOf(groups: readonly GroupLink[] = []): GroupKind[] {
  return [...new Set(groups.map(group => group.kind))]
}

const CANDIDATE_LIMIT = 80

/** Picker search includes pronunciation. Only shape groups prioritize spelling neighbours. */
export function createMemberSearch(
  words: LibrarySnapshot['words'], selected: readonly WordSnapshot[], kind: GroupKind, threshold: number,
) {
  const excluded = new Set(selected.map(word => word.id))
  const members = kind === 'shape' ? selected.map(prepareSpelling) : []
  const eligible = Object.values(words).filter(word => !excluded.has(word.id))

  function rank(word: WordSnapshot) {
    if (!members.length) return 0
    const spelling = prepareSpelling(word)
    let best = 0
    for (const member of members) {
      best = Math.max(best, similarityScore(spelling, member, Math.max(best, threshold - .1)))
      if (best === 1) break
    }
    return best
  }

  // A longer query may reuse a broader ranking. Retain all matches so a later
  // search can reach words beyond the visible 80. A cold narrow search scores
  // only its matches, including when a user adds a member with the filter open.
  let ranked: { needle: string; words: WordSnapshot[] } | undefined
  return (query: string) => {
    const needle = query.trim().toLocaleLowerCase()
    const matches = (word: WordSnapshot) =>
      `${word.text} ${word.gloss} ${word.phonetic ?? ''}`.toLocaleLowerCase().includes(needle)
    if (ranked && needle.includes(ranked.needle)) {
      if (ranked.needle === needle) return ranked.words.slice(0, CANDIDATE_LIMIT)
      const result: WordSnapshot[] = []
      for (const word of ranked.words) {
        if (matches(word)) result.push(word)
        if (result.length === CANDIDATE_LIMIT) break
      }
      return result
    }
    const matching = needle ? eligible.filter(matches) : eligible
    const ordered = matching.map(word => ({ word, score: rank(word) }))
      .sort((a, b) => b.score - a.score || compareLabels(a.word.text, b.word.text))
      .map(row => row.word)
    ranked = { needle, words: ordered }
    return ordered.slice(0, CANDIDATE_LIMIT)
  }
}

// A phrase can span the gloss and a group or several successive groups.
// Keep only enough of each side to match across a space, even for very long titles.
function spansFields(
  text: string, groups: readonly GroupLink[], titles: ReadonlyMap<GroupLink, string>, needle: string,
) {
  const width = needle.length - 1
  let tail = text.slice(-width)
  for (const group of groups) {
    const title = titles.get(group)!
    const boundary = tail + ' ' + title.slice(0, width)
    if (boundary.includes(needle)) return true
    tail = title.length >= width ? title.slice(-width) : boundary.slice(-width)
  }
  return false
}

// Build only while a query is active. Retain and search each title once per group.
export function createManagementSearch(view: ManagementView) {
  const titles = new Map<GroupLink, string>()
  const boundaries = new Set<string>()
  const rows = view.words.map(word => {
    const groups = view.relations[word.id]
    for (const group of groups) {
      if (titles.has(group)) continue
      const title = group.name.toLocaleLowerCase()
      titles.set(group, title)
      boundaries.add(' ' + title[0])
    }
    const senses = word.meanings.map(m => `${m.en} ${m.zh ?? ''}`).join(' ')
    // The original text has a trailing space and a space before each group.
    const text = `${word.text} ${word.gloss} ${senses} `.toLocaleLowerCase()
    return { word, text, groups }
  })
  const starts = [...boundaries]
  return (query: string) => {
    const needle = query.trim().toLocaleLowerCase()
    const words: WordSnapshot[] = []
    const matches = new Set<GroupLink>()
    const related = (group: GroupLink) => matches.has(group)
    // Resolve only the visible page. The first matching membership determines the jump,
    // while a direct headword or gloss match takes priority for highlighting.
    function describe(word: WordSnapshot) {
      const groups = view.relations[word.id]
      const target = groups.find(related)
      const highlightGroup = !!target &&
        !word.text.toLocaleLowerCase().includes(needle) && !word.gloss.toLocaleLowerCase().includes(needle)
      return { target, highlightGroup, groupText: groups.map(group => group.name).join(' · ') }
    }
    const result = { needle, words, describe }
    if (!needle) return result
    for (const [group, title] of titles) if (title.includes(needle)) matches.add(group)
    const mayCross = starts.some(start => needle.includes(start))
    for (const { word, text, groups } of rows) {
      if (
        text.includes(needle) || groups.some(related) ||
        (mayCross && groups.length && spansFields(text, groups, titles, needle))
      ) words.push(word)
    }
    words.sort((a, b) => compareWordText(a.text, b.text))
    return result
  }
}
