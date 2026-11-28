const MAX_ENTRY_LENGTH = 256

export function normalizeEntryText(value: string): string {
  return value.normalize('NFKC').trim().toLowerCase().replace(/[‘’]/g, "'").replace(/\s+/g, ' ')
}

/** WordNet lemma identity follows the shard index’s spelling convention. */
export function normalizeLemma(word: string) {
  return word.trim().toLowerCase().replaceAll('_', ' ').replace(/\s+/g, ' ')
}

export function parseEntries(value:string){
  const seen=new Set<string>(), words:string[]=[], invalid:string[]=[], repeated:string[]=[]
  for(const raw of value.split(/[;；\r\n]+/)){
    const text=normalizeEntryText(raw)
    if(!text)continue
    if(text.length > MAX_ENTRY_LENGTH || !/^[a-z]+(?:[' -][a-z]+)*$/.test(text)){invalid.push(text);continue}
    if(seen.has(text)){repeated.push(text);continue}
    seen.add(text);words.push(text)
  }
  return {words,invalid,repeated}
}
