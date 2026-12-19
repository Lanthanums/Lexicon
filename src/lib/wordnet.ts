export const WORDNET = { dataset: 'Open English WordNet', edition: '2025' } as const
export const WORDNET_LABEL = `${WORDNET.dataset} ${WORDNET.edition}`

/** WordNet lemma identity follows the shard index’s spelling convention. */
export function normalizeLemma(word: string) {
  return word.trim().toLowerCase().replaceAll('_', ' ').replace(/\s+/g, ' ')
}

export interface SynonymSense {
  id: string
  pos: string
  definition: string
  terms: string[]
  related?: true
}

export interface SynonymShard {
  lookup: Record<string, string[]>
  senses: Record<string, SynonymSense>
}

export function sensesFor(word: string, shard: SynonymShard): SynonymSense[] {
  const lemma = normalizeLemma(word)
  const ids = Object.hasOwn(shard.lookup, lemma) ? shard.lookup[lemma] : []
  return ids.map(id => shard.senses[id]).filter(sense => sense && sense.terms.includes(lemma))
}
