import type { GroupRef, LibraryState, Word } from '@/types'
import { groupTitle, userNotes } from './groupNames'

export type RelationFilter = GroupRef['kind']
export type ManagementFilters = Record<RelationFilter, boolean>
export type ManagementSort = 'newest' | 'oldest' | 'az' | 'za'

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
  words: Word[]
  latestAddedAt: number
}

export interface ManagementView {
  relations: Record<string, WordRelations>
  cards: ManagementCard[]
}

function latestAddedAt(words: Word[]): number {
  return words.reduce((latest, word) => Math.max(latest, word.addedAt), -Infinity)
}

export function deriveManagementView(state: LibraryState): ManagementView {
  const relations: Record<string, WordRelations> = Object.fromEntries(
    Object.keys(state.words).map(id => [id, { isolated: true, synonymIds: [] }]),
  )
  const cards: ManagementCard[] = []
  for (const group of Object.values(state.groups)) {
    const words = group.wordIds.map(id => state.words[id]).filter((word): word is Word => !!word)
    if (words.length < 2) continue
    words.forEach(word => { relations[word.id] = { ...relations[word.id], shapeId: group.id, isolated: false } })
    cards.push({ id: group.id, kind: 'shape', name: groupTitle(state,{kind:'shape',id:group.id}), words, latestAddedAt: latestAddedAt(words) })
  }
  for (const group of Object.values(state.synonymSets)) {
    const words = group.wordIds.map(id => state.words[id]).filter((word): word is Word => !!word)
    if (words.length < 2) continue
    words.forEach(word => {
      relations[word.id].synonymIds.push(group.id)
      relations[word.id].isolated = false
    })
    cards.push({ id: group.id, kind: 'synonym', name: groupTitle(state,{kind:'synonym',id:group.id}), notes: userNotes(group.notes), words, latestAddedAt: latestAddedAt(words) })
  }
  for (const group of Object.values(state.customSets ?? {})) {
    const words = group.wordIds.map(id => state.words[id]).filter((word): word is Word => !!word)
    if (words.length < 2) continue
    words.forEach(word => { relations[word.id] = {...relations[word.id], customId:group.id, isolated:false} })
    cards.push({id:group.id,kind:'custom',name:groupTitle(state,{kind:'custom',id:group.id}),notes:userNotes(group.notes),words,latestAddedAt:latestAddedAt(words)})
  }
  for (const word of Object.values(state.words)) {
    if (!relations[word.id]?.isolated) continue
    cards.push({ id: word.id, kind: 'isolated', name: word.text, words: [word], latestAddedAt: word.addedAt })
  }
  return { relations, cards }
}

export function filterManagementCards(cards: ManagementCard[], filters: ManagementFilters): ManagementCard[] {
  return cards.filter(card => filters[card.kind])
}

export function sortManagementCards(cards: ManagementCard[], sort: ManagementSort): ManagementCard[] {
  return [...cards].sort((a, b) => {
    if (sort === 'az' || sort === 'za') {
      const result = a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })
      return (sort === 'az' ? result : -result) || a.id.localeCompare(b.id)
    }
    return (sort === 'newest' ? b.latestAddedAt - a.latestAddedAt : a.latestAddedAt - b.latestAddedAt) || a.id.localeCompare(b.id)
  })
}

export function managementWords(cards: ManagementCard[], sort: ManagementSort): Word[] {
  const words = [...new Map(cards.flatMap(card => card.words).map(word => [word.id, word])).values()]
  return words.sort((a, b) => {
    if (sort === 'az' || sort === 'za') return (sort === 'az' ? 1 : -1) * a.text.localeCompare(b.text) || a.id.localeCompare(b.id)
    return (sort === 'newest' ? b.addedAt - a.addedAt : a.addedAt - b.addedAt) || a.id.localeCompare(b.id)
  })
}

// Build only while a query is active. Normalise group names and glosses once
// per library snapshot, preserving the original substring and sort semantics.
export function createManagementSearch(state: LibraryState, view = deriveManagementView(state)) {
  const namesByWord = new Map<string, string>()
  for (const card of view.cards) {
    if (card.kind === 'isolated') continue
    for (const word of card.words) namesByWord.set(word.id, (namesByWord.get(word.id) ?? '') + ' ' + card.name)
  }
  const rows = Object.values(state.words).map(word => ({
    word,
    text: `${word.text} ${word.gloss} ${word.meanings.map(m => `${m.en} ${m.zh ?? ''}`).join(' ')} ${namesByWord.get(word.id) ?? ''}`.toLocaleLowerCase(),
  }))
  return (query: string): Word[] => {
    const q = query.trim().toLocaleLowerCase()
    if (!q) return []
    return rows.filter(row => row.text.includes(q)).map(row => row.word)
      .sort((a, b) => a.text.localeCompare(b.text))
  }
}
