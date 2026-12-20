import type { LibrarySnapshot, WordSnapshot } from '../types/index'
import { verificationKey } from './libraryDefaults'
import { prepareSpelling, shapeScore } from './similarity'
import { normalizeLemma, WORDNET_LABEL, type SynonymSense } from './wordnet'

type KnownTerms = { readonly has: (term: string) => boolean }

export interface EntryEvidence {
  lookup(word: string): Promise<readonly SynonymSense[]>
  verify(word: string, signal?: AbortSignal): Promise<KnownTerms>
}

function matchingTerms(sense: SynonymSense, lemma: string, known: KnownTerms) {
  return sense.terms.filter(term => term !== lemma && known.has(term))
}

interface ShapeOption { id: string; score: number }
interface NearOption {
  ids: string[]
  groupId?: string
  note: string
}
export interface EntryPlan {
  shape: ShapeOption[]
  near: NearOption[]
  /** Set when synonym lookup could not finish; shape grouping is unaffected. */
  nearIssue?: 'verify' | 'offline'
}
export const isTie = (items: {score:number}[]) => items.length > 1 && items[0].score-items[1].score <= .05

// A planning attempt only appends words and synonym groups. A new attempt gets a fresh index.
function indexSynonyms(groups: LibrarySnapshot['synonymSets']) {
  const byWord = new Map<string, string[]>()
  const order = new Map<string, number>()

  function link(wordId: string, groupId: string) {
    const ids = byWord.get(wordId)
    if (ids) ids.push(groupId)
    else byWord.set(wordId, [groupId])
  }

  function addGroup(groupId: string) {
    order.set(groupId, order.size)
    for (const wordId of groups[groupId].wordIds) link(wordId, groupId)
  }
  Object.keys(groups).forEach(addGroup)

  return {
    groupsFor: (wordId: string) => byWord.get(wordId) ?? [],
    include(wordId: string, groupIds: readonly string[]) {
      for (const id of groupIds) {
        if (order.has(id)) link(wordId, id)
        else addGroup(id)
      }
      // Sense order may differ from the library's group order for the new word.
      byWord.get(wordId)?.sort((a, b) => order.get(a)! - order.get(b)!)
    },
  }
}

export function createEntryPlanner(state: LibrarySnapshot, signal: AbortSignal, evidence: EntryEvidence) {
  const library: { word: WordSnapshot; spelling: ReturnType<typeof prepareSpelling> }[] = []
  const byLemma = new Map<string, string>()
  const verified = verificationKey(state.settings) !== undefined

  let synonyms: ReturnType<typeof indexSynonyms> | undefined

  function addWord(word: WordSnapshot) {
    library.push({ word, spelling: prepareSpelling(word) })
    byLemma.set(normalizeLemma(word.text), word.id)
  }
  Object.values(state.words).forEach(addWord)

  function include(word: WordSnapshot, nearGroupIds: readonly string[]) {
    addWord(word)
    synonyms?.include(word.id, nearGroupIds)
  }

  async function planEntry(
    input: Pick<WordSnapshot, 'text' | 'phonetic'>,
    excludedShape?: ReadonlySet<string>,
  ): Promise<EntryPlan> {
    const shapeMap = new Map<string, number>()
    const spelling = prepareSpelling(input)
    const threshold = state.settings.threshold
    for (const { word, spelling: candidate } of library) {
      if (excludedShape?.has(word.id)) continue
      const score = shapeScore(spelling, candidate, threshold)
      if (score > (shapeMap.get(word.groupId) ?? 0)) shapeMap.set(word.groupId, score)
    }
    const shape = [...shapeMap].map(([id, score]) => ({ id, score })).sort((a, b) => b.score - a.score)
    const plan: EntryPlan = { shape, near: [] }
    try {
      const senses = await evidence.lookup(input.text)
      signal.throwIfAborted()
      if (!senses.length) return plan
      const lemma = normalizeLemma(input.text)
      const candidates = senses.map(sense => ({
        sense, terms: matchingTerms(sense, lemma, byLemma),
      })).filter(candidate => candidate.terms.length)
      // Verification can only remove offline candidates, so skip the network when none exist.
      if (!candidates.length) return plan
      const supported = verified
        ? await evidence.verify(input.text, signal)
        : undefined
      signal.throwIfAborted()
      const matchesBySense = candidates.map(({sense, terms}) => ({
        sense,
        ids: new Set(terms.filter(term => !supported || supported.has(term)).map(term => byLemma.get(term)!)),
      })).filter(match => match.ids.size)
      if (!matchesBySense.length) return plan
      synonyms ??= indexSynonyms(state.synonymSets)
      const existing = new Map<string, NearOption>()
      const newGroups = new Map<string, NearOption>()
      // Prefer the direct sense when two WordNet entries describe the same members.
      matchesBySense.sort((a, b) => Number(!!a.sense.related) - Number(!!b.sense.related))
      for (const {sense, ids} of matchesBySense) {
        const targets = new Set([...ids].flatMap(synonyms.groupsFor))
        const compatible = [...targets].filter(id => state.synonymSets[id].wordIds.every(wid => ids.has(wid)))
        const note = makeNote(sense, !!supported)
        if (compatible.length) {
          for (const groupId of compatible) {
            if (!existing.has(groupId)) existing.set(groupId, {groupId, ids: [...state.synonymSets[groupId].wordIds], note})
          }
          continue
        }
        if (sense.related && matchesBySense.some(match => !match.sense.related && [...ids].every(id => match.ids.has(id)))) continue
        const key = JSON.stringify([...ids].sort())
        if (!newGroups.has(key)) newGroups.set(key, {ids: [...ids], note})
      }
      plan.near = [...existing.values(), ...newGroups.values()]
    } catch(error) {
      if (signal.aborted) throw error
      plan.nearIssue = verified ? 'verify' : 'offline'
    }
    return plan
  }
  return { planEntry, include, verified }
}

// Snapshot only the membership used to warm the network cache. The final plan always uses the live draft.
export function createEntryPrefetch(state: LibrarySnapshot, evidence: EntryEvidence, texts: string[], signal: AbortSignal) {
  const known = verificationKey(state.settings) !== undefined
    ? new Set([...Object.values(state.words).map(word => normalizeLemma(word.text)), ...texts.map(normalizeLemma)])
    : undefined
  return async (text: string) => {
    try {
      const senses = await evidence.lookup(text)
      if (!known || signal.aborted || !senses.length) return
      const lemma = normalizeLemma(text)
      if (senses.some(sense => matchingTerms(sense, lemma, known).length > 0)) await evidence.verify(text)
    } catch { /* Planning reports a failure if it needs the result. */ }
  }
}

function makeNote(sense: SynonymSense, verified: boolean): string {
  return `来源：${WORDNET_LABEL} · ${sense.id}\n${sense.related ? '相近义项' : '义项'}：${sense.definition}${verified ? '\nDatamuse 词形关系支持；不保证当前义项可任意互换。' : ''}`
}
