import type { GroupKind, GroupRef, LibrarySnapshot, SynonymSet, WordSnapshot } from '../types/index'

export const RELATION_LABELS = Object.freeze({
  shape: '形近组',
  synonym: '近义组',
  custom: '自定义组',
  isolated: '独立单词',
} satisfies Record<GroupRef['kind'], string>)

const OPEN: Record<string, string> = {
  '(': ')',
  '（': '）',
  '[': ']',
  '【': '】',
  '<': '>',
  '〈': '〉',
  '〔': '〕',
}
const PREFIX = /^(?:形近组|近义组|近义词群|自定义组)(?=[\s·•:：-])\s*[·•:：-]?\s*/
const LEGACY_SYNONYM_SUFFIX = /[·•]\s*近义词(?:群|组)?\s*$/
const unprefix = (name: string) => name.trim().replace(PREFIX, '')

// Qualifiers can be nested. Keep the original text when a closer is missing or mismatched.
function qualifierLength(text: string) {
  const first = OPEN[text[0]]
  if (!first) return 0
  const stack = [first]
  for (let i = 1; i < text.length; i++) {
    const closer = OPEN[text[i]]
    if (closer) stack.push(closer)
    else if (text[i] === stack.at(-1)) {
      stack.pop()
      if (!stack.length) return i + 1
    }
  }
  return 0
}

/** Short label only. The original dictionary definition is never rewritten. */
export function coreGloss(gloss: string): string {
  let text = gloss
    .trim()
    .replace(/^\d+[.、)）]\s*/, '')
    .replace(/^(?:(?:n|v|vi|vt|adj|adv|prep|conj|pron|interj)\.\s*)+/i, '')
  for (let pass = 0; pass < 20; pass++) {
    const skip = qualifierLength(text)
    if (!skip) break
    text = text.slice(skip).trim().replace(/^[：:，,；;、]\s*/, '')
  }

  const first = text.split(/[；;，,\n]/, 1)[0].replace(/^[：:、\s]+/, '')
  let end = first.length
  while (end && /[。\s]/.test(first[end - 1])) end--
  const label = first.slice(0, end)
  // Match code points, including non-BMP characters, without allocating the entire definition twice.
  const truncated = /^(.{24})./su.exec(label)
  return truncated ? truncated[1] + '…' : label
}

type NamedGroup = Partial<Pick<SynonymSet, 'name' | 'nameSource'>>

function automaticName(group: NamedGroup): boolean {
  return group.nameSource ? group.nameSource === 'auto' : LEGACY_SYNONYM_SUFFIX.test(group.name ?? '')
}

/** Manual names are the only names shown in the editor input and card heading. */
export function editableName(group: NamedGroup | undefined): string {
  if (!group || automaticName(group)) return ''
  return group.nameSource === 'manual' ? group.name?.trim() ?? '' : unprefix(group.name ?? '')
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

/** Only an explicit edit can classify a legacy name. A blank edit clears it. */
export function storedGroupName(
  state: Pick<LibrarySnapshot, 'words'>,
  kind: GroupKind,
  ids: string[],
  source: NamedGroup,
  edit?: string,
): Pick<SynonymSet, 'name' | 'nameSource'> {
  if (edit === undefined && source.name && source.nameSource !== 'auto') {
    return { name: source.name, nameSource: source.nameSource }
  }
  const manual = edit?.trim()
  if (manual) return { name: manual, nameSource: 'manual' }
  if (kind !== 'synonym') return { name: '', nameSource: 'auto' }

  const generated = edit === undefined ? unprefix(source.name ?? '').replace(LEGACY_SYNONYM_SUFFIX, '') : ''
  const name = coreGloss(generated) || firstCoreGloss(ids.map(id => state.words[id])) || '未命名'
  return { name, nameSource: 'auto' }
}

export function memberPreview(words: WordSnapshot[]): string {
  return (
    words
      .slice(0, 3)
      .map((word) => word.text)
      .join(' / ') + (words.length > 3 ? ' …' : '')
  )
}

export function groupTitle(kind: GroupKind, group: NamedGroup, words: WordSnapshot[]): string {
  if (group.nameSource === 'manual' && group.name?.trim()) return RELATION_LABELS[kind] + ' · ' + group.name.trim()
  const raw = unprefix(group.name ?? '')
  if (kind === 'synonym') {
    const bare = raw.replace(LEGACY_SYNONYM_SUFFIX, '').trim()
    const label = automaticName(group) ? coreGloss(bare) : bare
    return RELATION_LABELS.synonym + ' · ' + (label || firstCoreGloss(words) || '未命名')
  }
  const label = group.nameSource === 'auto' ? '' : raw
  return RELATION_LABELS[kind] + ' · ' + (label || memberPreview(words))
}

export function isWordNetSource(notes: string): boolean {
  return /^来源[：:]\s*Open English WordNet/.test(notes)
}

export function userNotes(notes: string): string {
  return isWordNetSource(notes.trim()) ? '' : notes
}
