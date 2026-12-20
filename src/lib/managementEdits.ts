import type { GroupKind, LibrarySnapshot, LibraryState, WordSnapshot, WordMeaning } from '../types'
import { editableName, userNotes } from './groupNames'
import { saveGroup } from './grouping'
import { rateMastery } from './memorySchedule'
import { readRelation, type RelationTarget } from './relations'

const TEXT_FIELDS = ['gloss', 'phonetic', 'usageNote', 'example'] as const

export type WordEdit = Required<Pick<WordSnapshot, typeof TEXT_FIELDS[number]>> & {
  // Keep slots stable until save so removing a row never retargets other edits or pending undos.
  meanings: readonly (WordMeaning | null)[]
}

export type WordChange = (current: WordEdit) => Partial<WordEdit> | undefined

/** Untouched fields stay live while retries or undo update the underlying word. */
export function editableWord(word: WordSnapshot, edits?: Partial<WordEdit>): WordEdit {
  return {
    gloss: edits?.gloss ?? word.gloss,
    phonetic: edits?.phonetic ?? word.phonetic ?? '',
    meanings: edits?.meanings ?? word.meanings,
    usageNote: edits?.usageNote ?? word.usageNote ?? '',
    example: edits?.example ?? word.example ?? '',
  }
}

interface GroupFields {
  kind: GroupKind
  name: string
  notes: string
  ids: string[]
}

export interface EditorDraft extends GroupFields {
  target: RelationTarget
  initial: GroupFields & { groupId?: string }
  baselineIds: string[]
  ownMembershipChange: boolean
  edits: Record<string, Partial<WordEdit>>
  mastery: Record<string, number>
}

export function editDraftWord(draft: EditorDraft, word: WordSnapshot, change: WordChange): EditorDraft {
  const previous = draft.edits[word.id]
  const patch = change(editableWord(word, previous))
  if (!patch) return draft
  return { ...draft, edits: { ...draft.edits, [word.id]: { ...previous, ...patch } } }
}

export function openManagementDraft(state: LibrarySnapshot, target: RelationTarget): EditorDraft {
  const group = readRelation(state, target)
  const fields: GroupFields = {
    name: editableName(group),
    notes: userNotes(group?.notes ?? ''),
    kind: target.kind === 'isolated' ? 'custom' : target.kind,
    ids: (group?.wordIds ?? (target.kind === 'isolated' ? [target.id] : [])).filter(id => !!state.words[id]),
  }
  return {
    target, ...fields, initial: { ...fields, groupId: group?.id }, baselineIds: fields.ids,
    ownMembershipChange: false, edits: {}, mastery: {},
  }
}

/** A newly created relation requires two members. An existing workspace can fall back to editing its last word. */
export function inspectManagementDraft(state: LibrarySnapshot, draft: EditorDraft) {
  const { target, initial, ids, baselineIds, ownMembershipChange } = draft
  const sourceGroup = readRelation(state, target)
  const sourceMissing = target.kind === 'isolated'
    ? !state.words[target.id]
    : !!target.id && !sourceGroup && !ownMembershipChange
  const single = ids.length === 1 && (target.kind === 'isolated' || ownMembershipChange)
  const incomplete = ids.length < 2 && !single
  // Membership and word edits are independent. Save writes all live edits,
  // including a word that was detached. Correct visible rows in display order first.
  const edits = Object.keys(draft.edits)
  const blank = (id: string) =>
    draft.edits[id] && state.words[id] && !editableWord(state.words[id], draft.edits[id]).gloss.trim()
  const blankGloss = edits.length ? ids.find(blank) ?? edits.find(blank) : undefined
  const nameChanged = draft.name.trim() !== initial.name.trim()
  const dirty = nameChanged || draft.notes !== initial.notes || draft.kind !== initial.kind ||
    ids.length !== baselineIds.length || ids.some((id, i) => baselineIds[i] !== id) ||
    edits.length > 0 || Object.keys(draft.mastery).length > 0
  return { sourceGroup, sourceMissing, single, incomplete, blankGloss, nameChanged, dirty }
}

function discardWordFields(draft: EditorDraft, removed: string[]) {
  const edits = { ...draft.edits }, mastery = { ...draft.mastery }
  for (const id of removed) {
    delete edits[id]
    delete mastery[id]
  }
  return { edits, mastery }
}

export function pruneMissingWords(draft: EditorDraft, words: LibrarySnapshot['words']): EditorDraft {
  const missing = draft.ids.filter(id => !words[id])
  if (!missing.length) return draft
  return { ...draft, ids: draft.ids.filter(id => !!words[id]), ...discardWordFields(draft, missing) }
}

/** Insert relative to a live row. Moving the source also shifts any following destination. */
export function moveMember(ids: string[], source: string, target: string, after: boolean) {
  const from = ids.indexOf(source), anchor = ids.indexOf(target)
  if (from < 0 || anchor < 0 || from === anchor) return ids
  const to = anchor + (after ? 1 : 0) - (from < anchor ? 1 : 0)
  if (from === to) return ids
  const next = [...ids]
  next.splice(from, 1)
  next.splice(to, 0, source)
  return next
}

/** Local removals are still unsaved. Persisted detachments and deletions change the discard baseline immediately. */
export function removeDraftMember(draft: EditorDraft, id: string, operation: 'local' | 'detach' | 'delete'): EditorDraft {
  const ids = draft.ids.filter(current => current !== id)
  if (operation === 'local') return { ...draft, ids }
  return {
    ...draft, ids, ownMembershipChange: true, baselineIds: draft.baselineIds.filter(current => current !== id),
    ...(operation === 'delete' ? discardWordFields(draft, [id]) : {}),
  }
}

export function restoreDraftMember(draft: EditorDraft, id: string, index: number): EditorDraft {
  // The original order is independent of any reordering done since the editor opened.
  const { initial, baselineIds } = draft
  const ids = [...draft.ids]
  if (!ids.includes(id)) ids.splice(Math.max(0, index), 0, id)
  if (!initial.ids.includes(id) || baselineIds.includes(id)) return { ...draft, ids }
  const restored = new Set([...baselineIds, id])
  return { ...draft, ids, baselineIds: initial.ids.filter(wid => restored.has(wid)) }
}

/** Recheck against the live transaction draft. Word edits and membership are published together. */
export function saveManagementEdits(state: LibraryState, draft: EditorDraft, now = Date.now()): void {
  const { target, kind } = draft
  const { sourceGroup, sourceMissing, single, incomplete, blankGloss, nameChanged } = inspectManagementDraft(state, draft)
  if (sourceMissing) throw new Error(target.kind === 'isolated' ? '这个单词已不存在' : '该关系已不存在，无法保存')
  if (incomplete) throw new Error('至少保留两个单词')
  if (blankGloss) throw new Error('中文释义不能为空')

  if (!single) {
    const destination = !sourceGroup && draft.ownMembershipChange ? { kind } : target
    const nameSource = sourceGroup && 'nameSource' in sourceGroup ? sourceGroup.nameSource : undefined
    const keepName = !!draft.initial.groupId && !nameChanged && !draft.name.trim()
    saveGroup(state, destination, {
      kind, name: keepName ? sourceGroup?.name ?? '' : draft.name.trim(),
      nameSource: keepName ? nameSource ?? 'auto' : undefined,
      notes: draft.notes.trim(), wordIds: draft.ids,
    })
  }

  for (const [wordId, edit] of Object.entries(draft.edits)) {
    const word = state.words[wordId]
    if (!word) continue
    for (const field of TEXT_FIELDS) {
      const value = edit[field]
      if (value !== undefined) word[field] = value.trim()
    }
    if (edit.meanings) word.meanings = structuredClone(edit.meanings.filter(meaning => meaning !== null))
  }

  for (const [wordId, level] of Object.entries(draft.mastery)) {
    if (state.words[wordId]) state.stats[wordId] = rateMastery(state.stats[wordId], level, now)
  }
}
