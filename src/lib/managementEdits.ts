import type { GroupKind, LibraryState, WordSnapshot, WordMeaning } from '../types'
import { editableName, userNotes } from './groupNames'
import { saveGroup } from './grouping'
import { rateMastery } from './memorySchedule'
import type { ManagedTables } from './libraryEdits'
import { readRelation, type RelationData, type RelationTarget } from './relations'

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
  edits: Record<string, Partial<WordEdit> & { originalMeanings?: WordSnapshot['meanings'] }>
  mastery: Record<string, number>
}

export function editDraftWord(draft: EditorDraft, word: WordSnapshot, change: WordChange): EditorDraft {
  const previous = draft.edits[word.id]
  const patch = change(editableWord(word, previous))
  if (!patch) return draft
  const edit = { ...previous, ...patch }
  if (patch.meanings && !edit.originalMeanings) edit.originalMeanings = word.meanings
  return { ...draft, edits: { ...draft.edits, [word.id]: edit } }
}

function groupText(group: ReturnType<typeof readRelation>) {
  return { name: editableName(group), notes: userNotes(group?.notes ?? '') }
}

function sameMembers(ids: readonly string[], baseline: readonly string[]) {
  return ids === baseline || (ids.length === baseline.length && ids.every((id, i) => id === baseline[i]))
}

export function openManagementDraft(state: RelationData, target: RelationTarget): EditorDraft {
  const group = readRelation(state, target)
  const fields: GroupFields = {
    ...groupText(group),
    kind: target.kind === 'isolated' ? 'custom' : target.kind,
    ids: (group?.wordIds ?? (target.kind === 'isolated' ? [target.id] : [])).filter(id => !!state.words[id]),
  }
  return {
    target, ...fields, initial: { ...fields, groupId: group?.id }, baselineIds: fields.ids,
    ownMembershipChange: false, edits: {}, mastery: {},
  }
}

/** A newly created relation requires two members. An existing workspace can fall back to editing its last word. */
export function inspectManagementDraft(state: RelationData, draft: EditorDraft) {
  const { target, initial, ids, baselineIds, ownMembershipChange } = draft
  const sourceGroup = readRelation(state, target)
  const sourceMissing = target.kind === 'isolated'
    ? !state.words[target.id]
    : !!target.id && !sourceGroup && !ownMembershipChange
  // The picker can clear its last unsaved choice. The list requires a member,
  // and an editor opened on an isolated word must always keep that word.
  const anchorId = target.kind === 'isolated' ? target.id : undefined
  const requiredId = ids.length === 1 ? ids[0] : anchorId
  const single = ids.length === 1 && (anchorId !== undefined || ownMembershipChange)
  const incomplete = ids.length < 2 && !single
  // Membership and word edits are independent. Save writes all live edits,
  // including a word that was detached. Correct visible rows in display order first.
  const edits = Object.keys(draft.edits)
  const blank = (id: string) =>
    draft.edits[id] && state.words[id] && !editableWord(state.words[id], draft.edits[id]).gloss.trim()
  const blankGloss = edits.length ? ids.find(blank) ?? edits.find(blank) : undefined
  const nameChanged = draft.name.trim() !== initial.name.trim()
  const dirty = nameChanged || draft.notes !== initial.notes || draft.kind !== initial.kind ||
    !sameMembers(ids, baselineIds) ||
    edits.length > 0 || Object.keys(draft.mastery).length > 0
  return { sourceGroup, sourceMissing, anchorId, requiredId, single, incomplete, blankGloss, nameChanged, dirty }
}

function discardWordFields(draft: EditorDraft, removed: string[]) {
  const edits = { ...draft.edits }, mastery = { ...draft.mastery }
  for (const id of removed) {
    delete edits[id]
    delete mastery[id]
  }
  return { edits, mastery }
}

// Undo can restore the group behind an open editor. Follow fields the user has
// not edited, keeping the ordered membership as one field. The editor's own
// detach/restore operations maintain their baseline separately.
function followGroup(state: RelationData, draft: EditorDraft): EditorDraft {
  const group = readRelation(state, draft.target)
  if (!group) return draft
  const { initial, baselineIds } = draft
  const { name, notes } = groupText(group)
  // A locally reordered list keeps its original baseline until the user resolves the difference.
  const changed = !draft.ownMembershipChange && sameMembers(draft.ids, baselineIds) &&
    !sameMembers(baselineIds, group.wordIds)
  if (!changed && name === initial.name && notes === initial.notes) return draft
  const liveIds = changed ? [...group.wordIds] : baselineIds
  return {
    ...draft,
    initial: { ...initial, name, notes, ids: changed ? liveIds : initial.ids },
    name: draft.name === initial.name ? name : draft.name,
    notes: draft.notes === initial.notes ? notes : draft.notes,
    ids: changed ? liveIds : draft.ids,
    baselineIds: liveIds,
  }
}

export function refreshManagementDraft(state: RelationData, previous: EditorDraft): EditorDraft {
  const draft = followGroup(state, previous)
  const missing = previous.ids.filter(id => !state.words[id])
  if (!missing.length) return draft
  return { ...draft, ids: draft.ids.filter(id => !!state.words[id]), ...discardWordFields(draft, missing) }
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

type ListChange =
  | { kind: 'members'; saved: readonly string[]; proposed: readonly string[] }
  | { kind: 'meanings'; id: string; saved: WordSnapshot['meanings']; proposed: WordSnapshot['meanings'] }

export class DraftConflict extends Error {
  readonly change: ListChange

  constructor(change: ListChange) {
    super(change.kind === 'members' ? '成员或顺序有变动' : '词典释义有变动')
    this.change = change
  }
}

// Preserve empty slots while editing. A remove followed by undo no longer owns the list.
function changedMeanings(edit: EditorDraft['edits'][string]) {
  if (!edit.meanings) return
  const proposed = edit.meanings.filter(row => row !== null)
  if (JSON.stringify(proposed) !== JSON.stringify(edit.originalMeanings)) return proposed
}

function checkListChanges(state: RelationData, draft: EditorDraft) {
  const members = readRelation(state, draft.target)?.wordIds
  if (members && !sameMembers(draft.ids, draft.baselineIds) &&
      !sameMembers(members, draft.baselineIds) && !sameMembers(members, draft.ids)) {
    throw new DraftConflict({ kind: 'members', saved: members, proposed: draft.ids })
  }
  for (const [id, edit] of Object.entries(draft.edits)) {
    const saved = state.words[id]?.meanings
    if (!saved || !edit.originalMeanings) continue
    const proposed = changedMeanings(edit)
    if (!proposed) continue
    const current = JSON.stringify(saved)
    if (current !== JSON.stringify(edit.originalMeanings) && current !== JSON.stringify(proposed)) {
      throw new DraftConflict({ kind: 'meanings', id, saved, proposed })
    }
  }
}

/** A decision acknowledges only the rows shown in this prompt. Save rechecks the latest state. */
export function resolveDraftConflict(draft: EditorDraft, change: ListChange, choice: 'mine' | 'saved'): EditorDraft {
  if (change.kind === 'members') {
    const baselineIds = [...change.saved]
    return {
      ...draft, baselineIds, initial: { ...draft.initial, ids: baselineIds },
      ids: choice === 'saved' ? baselineIds : draft.ids,
    }
  }
  const edits = { ...draft.edits }
  const edit = { ...edits[change.id] }
  if (choice === 'mine') edit.originalMeanings = change.saved
  else {
    delete edit.originalMeanings
    delete edit.meanings
  }
  if (Object.keys(edit).length) edits[change.id] = edit
  else delete edits[change.id]
  return { ...draft, edits }
}

/** Recheck against the live transaction draft. Word edits and membership are published together. */
export function saveManagementEdits(state: ManagedTables, pending: EditorDraft, now = Date.now()): void {
  const draft = followGroup(state, pending)
  const { target, kind } = draft
  const { sourceGroup, sourceMissing, single, incomplete, blankGloss, nameChanged } = inspectManagementDraft(state, draft)
  if (sourceMissing) throw new Error(target.kind === 'isolated' ? '这个单词已不存在' : '该关系已不存在，无法保存')
  if (incomplete) throw new Error('至少保留两个单词')
  if (blankGloss) throw new Error('中文释义不能为空')
  checkListChanges(state, draft)

  if (!single) {
    const destination = !sourceGroup && draft.ownMembershipChange ? { kind } : target
    const keepName = !!draft.initial.groupId && !nameChanged && !draft.name.trim()
    saveGroup(state, destination, {
      kind, name: keepName ? sourceGroup?.name ?? '' : draft.name.trim(),
      nameSource: keepName ? sourceGroup?.nameSource ?? 'auto' : undefined,
      notes: draft.notes.trim(), wordIds: draft.ids,
    })
  }

  saveWordChanges(state, draft, now)
}

// Detaching a word removes its membership only. Deleting it also discards pending fields and ratings.
function saveWordChanges(
  { words, stats }: Pick<LibraryState, 'words' | 'stats'>,
  { edits, mastery }: Pick<EditorDraft, 'edits' | 'mastery'>,
  now: number,
) {
  for (const [wordId, edit] of Object.entries(edits)) {
    const word = words[wordId]
    if (!word) continue
    for (const field of TEXT_FIELDS) {
      const value = edit[field]
      if (value !== undefined) word[field] = value.trim()
    }
    const meanings = changedMeanings(edit)
    if (meanings) word.meanings = structuredClone(meanings)
  }

  for (const [wordId, level] of Object.entries(mastery)) {
    if (words[wordId]) stats[wordId] = rateMastery(stats[wordId], level, now)
  }
}
