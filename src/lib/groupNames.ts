import type { GroupKind, GroupRef, LibrarySnapshot, SynonymSet, WordSnapshot } from '../types/index'
import { readRelation, type RelationData } from './relations'

export const RELATION_LABELS: Record<GroupRef['kind'], string> = {
  shape: '形近组',
  synonym: '近义组',
  custom: '自定义组',
  isolated: '独立单词',
}

const OPEN: Record<string,string> = {'(':')','（':'）','[':']','【':'】','<':'>','〈':'〉','〔':'〕'}
const PREFIX = /^(?:形近组|近义组|近义词群|自定义组)\s*[·•:：-]?\s*/
const LEGACY_SYNONYM_SUFFIX = /[·•]\s*近义词(?:群|组)?\s*$/
const unprefix = (name:string) => name.trim().replace(PREFIX,'')

/** Short label only. The original dictionary definition is never rewritten. */
export function coreGloss(gloss:string): string {
  let text=gloss.trim().replace(/^\d+[.、)）]\s*/, '').replace(/^(?:(?:n|v|vi|vt|adj|adv|prep|conj|pron|interj)\.\s*)+/i,'')
  for(let pass=0;pass<20;pass++) {
    const end=OPEN[text[0]]
    if(!end) break
    const stack:string[]=[]
    let close=-1
    for(let i=0;i<text.length;i++) {
      if(OPEN[text[i]])stack.push(OPEN[text[i]])
      else if(stack.length && text[i]===stack.at(-1)) {stack.pop();if(!stack.length){close=i;break}}
    }
    if(close<0)break
    const remaining=text.slice(close+1).trim().replace(/^[：:，,；;、]\s*/, '')
    if(!remaining)return ''
    text=remaining
  }
  text=text.split(/[；;，,\n]/)[0].trim().replace(/^[：:、\s]+|[。；;\s]+$/g,'')
  if(!text)return ''
  return Array.from(text).length>24?Array.from(text).slice(0,24).join('')+'…':text
}

type NamedGroup = Partial<Pick<SynonymSet, 'name' | 'nameSource'>>

function automaticName(group: NamedGroup): boolean {
  return group.nameSource === 'auto' || LEGACY_SYNONYM_SUFFIX.test(group.name ?? '')
}

/** Manual names are the only names shown in the editor input and card heading. */
export function editableName(group: NamedGroup | undefined): string {
  return group && !automaticName(group) ? unprefix(group.name ?? '') : ''
}

/** Strip the generated display prefix only. A literal name such as "近义组长" is valid. */
export function titleWithoutKind(title: string): string {
  return title.replace(/^(?:形近组|近义组|自定义组)\s*·\s*/, '')
}

export function cardHeading(group: NamedGroup | undefined, title: string): string {
  return group?.name?.trim() && !automaticName(group) ? titleWithoutKind(title) : ''
}

export function firstCoreGloss(words: WordSnapshot[]): string {
  for (const word of words) {
    const label = coreGloss(word.gloss)
    if (label) return label
  }
  return ''
}

export function synonymName(name: string, words: WordSnapshot[], nameSource?: SynonymSet['nameSource']): string {
  const bare = unprefix(name).replace(LEGACY_SYNONYM_SUFFIX, '').trim()
  const label = automaticName({ name, nameSource }) ? coreGloss(bare) : bare
  return RELATION_LABELS.synonym + ' · ' + (label || firstCoreGloss(words) || '未命名')
}

/** Writes historically strip fewer prefixes than display. Keep user text in stored records. */
export function storedGroupName(state: LibrarySnapshot, kind: GroupKind, ids: string[], source: NamedGroup): string {
  const fallback = () => kind === 'synonym' ? firstCoreGloss(ids.map(id => state.words[id])) || '未命名' : ''
  const raw = source.name?.trim()
  const derived = raw
    ? raw.replace(/^(?:形近组|近义组|自定义组)\s*[·•:：]?\s*/, '').replace(/\s*[·•]\s*近义词\s*$/, '')
    : fallback()
  return source.nameSource === 'auto' && source.name ? coreGloss(derived) || fallback() : derived
}

export function memberPreview(words: WordSnapshot[]): string {
  return words.slice(0, 3).map(word => word.text).join(' / ') + (words.length > 3 ? ' …' : '')
}

export function groupTitle(state: RelationData, ref: GroupRef): string {
  if (ref.kind === 'isolated') return state.words[ref.id]?.text || '单词'
  const group = readRelation(state, ref)
  if (!group) return RELATION_LABELS[ref.kind]
  const words = group.wordIds.map(id => state.words[id]).filter(Boolean)
  const source = 'nameSource' in group ? group.nameSource : undefined
  if (ref.kind === 'synonym') return synonymName(group.name ?? '', words, source)
  const raw = unprefix(group.name ?? '')
  const label = ref.kind === 'custom' && source === 'auto' ? coreGloss(raw) : raw
  return RELATION_LABELS[ref.kind] + ' · ' + (label || memberPreview(words))
}

export function isWordNetSource(notes: string): boolean {
  return /^来源[：:]\s*Open English WordNet/.test(notes)
}

export function userNotes(notes: string): string {
  return isWordNetSource(notes.trim()) ? '' : notes
}
