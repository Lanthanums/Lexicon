import type { DragItem, GroupKind, GroupRef, SynonymSet, WordGroup } from '../types/index'
import { RELATION_KINDS } from '../types'
import { RELATION_LABELS, storedGroupName, userNotes } from './groupNames'
import { prepareSpelling, shapeScore } from './similarity'
import { freshGroupId, readRelation, relationTable, sameGroup, type GroupDraft, type RelationData, type RelationTarget } from './relations'

export function dropKindAt(position: number, active: GroupKind | null): GroupKind {
  // Use the settled widths. An active zone keeps a wider hit area as the
  // animation runs, so a stationary pointer cannot cause a selection loop.
  const first = active === null ? 1 / 3 : active === 'shape' ? .5 : .25
  const second = active === null ? 2 / 3 : active === 'custom' ? .5 : .75
  return RELATION_KINDS[position < first ? 0 : position < second ? 1 : 2]
}

function requireGroup(state: GroupDraft, ref: GroupRef) {
  if (ref.kind === 'isolated') throw new Error('请选择一个关系组')
  const group = relationTable(state, ref.kind)[ref.id]
  if (!group) throw new Error('这个分组已发生变化，请重试')
  return group
}

function members(state: RelationData, ref: GroupRef) {
  if (ref.kind === 'isolated') return state.words[ref.id] ? [ref.id] : undefined
  const ids = readRelation(state, ref)?.wordIds
  if (ids && ids.length >= 2 && ids.every(id => state.words[id])) return ids
}

function detach(state: GroupDraft, kind: GroupKind, selected: ReadonlySet<string>, except?: string) {
  if (kind === 'synonym') return
  for (const group of Object.values(relationTable(state, kind))) {
    if (group.id !== except) group.wordIds = group.wordIds.filter(id => !selected.has(id))
  }
}

function consume(state: GroupDraft, ref: GroupRef) {
  if (ref.kind !== 'isolated') delete relationTable(state, ref.kind)[ref.id]
}

export function removeGroupMember(state: GroupDraft, ref: GroupRef, wordId: string): void {
  const group = requireGroup(state, ref)
  if (!state.words[wordId] || !group.wordIds.includes(wordId)) throw new Error('这个单词已不在本组中')
  group.wordIds = group.wordIds.filter(id => id !== wordId)
}

function write(
  state: GroupDraft, kind: GroupKind, id: string, selected: ReadonlySet<string>,
  source: Partial<SynonymSet & WordGroup>,
) {
  const wordIds = [...selected]
  const name = storedGroupName(state, kind, wordIds, source)
  const common = {
    id, wordIds, createdAt: source.createdAt ?? Date.now(), notes: source.notes ?? '', provenance: source.provenance,
  }
  if (kind === 'shape') {
    state.groups[id] = { ...common, name: name || undefined, manual: true, kind: 'confusable' }
  } else {
    const value: SynonymSet = { ...common, name, nameSource: source.nameSource ?? (name ? 'manual' : 'auto') }
    if (kind === 'synonym') state.synonymSets[id] = value
    else (state.customSets ??= {})[id] = value
  }
}

type BlockedDrop = { allowed: false; reason: string }
type DropChoice = BlockedDrop | {
  allowed: true
  action: 'join' | 'create' | 'merge'
  effect: 'copy' | 'move'
}

interface DropSelection {
  from: GroupRef
  target: GroupRef
  wordId?: string
  sourceIds: readonly string[]
  targetIds: readonly string[]
  selected: ReadonlySet<string>
}

type DropPlan = BlockedDrop | {
  allowed: true
  selection: DropSelection
  keepId?: string
  consumed: GroupRef[]
  movesMember: boolean
}

export interface DropPreview {
  choices: Record<GroupKind, DropChoice>
  recommended: GroupKind[]
}

type Memberships = Readonly<Record<string, readonly GroupRef[]>>

/** Preview reuses the displayed snapshot's index. A commit always checks the live draft itself. */
function affectedGroups(state: RelationData, kind: GroupKind, ids: ReadonlySet<string>, memberships?: Memberships) {
  const table = relationTable(state, kind)
  if (!memberships) return Object.values(table)
  const groups = new Set<string>()
  for (const id of ids) {
    for (const ref of memberships[id]) if (ref.kind === kind) groups.add(ref.id)
    // Synonyms may overlap. Only a duplicate or a superset can affect the result,
    // and either must include the first word. Exclusive kinds must check every word.
    if (kind === 'synonym') break
  }
  return Array.from(groups, id => table[id])
}

// All three choices use the same ordered selection. A commit builds it again on the live draft.
function selectDrop(state: RelationData, source: DragItem, target: GroupRef): DropSelection | BlockedDrop {
  const from = source.ref
  if (sameGroup(from, target)) return { allowed: false, reason: '原卡片' }
  const fromIds = members(state, from)
  const targetIds = members(state, target)
  if (!fromIds || !targetIds) return { allowed: false, reason: '卡片已变化' }
  const wordId = source.wordId ?? (from.kind === 'isolated' ? from.id : undefined)
  if (wordId && !fromIds.includes(wordId)) return { allowed: false, reason: '单词已移出' }
  const sourceIds = wordId ? [wordId] : fromIds
  const selected = new Set(targetIds)
  for (const id of sourceIds) selected.add(id)
  if (selected.size < 2) return { allowed: false, reason: '需要两个不同的词' }
  return { from, target, wordId, sourceIds, targetIds, selected }
}

/** A single-word drop preserves group cards. Whole-card drops combine the participating groups. */
function planDrop(
  state: RelationData, selection: DropSelection | BlockedDrop, kind: GroupKind, memberships?: Memberships,
): DropPlan {
  if ('reason' in selection) return selection
  const { from, target, wordId, targetIds, selected } = selection
  if (wordId && target.kind === kind && targetIds.includes(wordId)) {
    return { allowed: false, reason: '已在当前组' }
  }
  const consumed = wordId ? [target].filter(ref => ref.kind === kind) :
    [from, target].filter(ref => ref.kind !== 'isolated')
  const keepId = target.kind === kind ? target.id : !wordId && from.kind === kind ? from.id : undefined
  let movesMember = false
  for (const group of affectedGroups(state, kind, selected, memberships)) {
    if (group.wordIds.length < 2 || consumed.some(ref => ref.kind === kind && ref.id === group.id)) continue
    if (group.wordIds.length === selected.size && group.wordIds.every(id => selected.has(id))) {
      return { allowed: false, reason: '已有相同分组' }
    }
    if (kind === 'synonym') continue
    for (const id of group.wordIds) {
      if (!selected.has(id)) continue
      if (id !== wordId) return { allowed: false, reason: `其他${RELATION_LABELS[kind]}会受影响` }
      movesMember = true
    }
  }
  return { allowed: true, selection, keepId, consumed, movesMember }
}

/** Recheck the preview against the private draft. The transaction reconciles memberships once. */
export function mergeGroups(state: GroupDraft, source: DragItem, target: GroupRef, kind: GroupKind): GroupRef {
  const plan = planDrop(state, selectDrop(state, source, target), kind)
  if (!plan.allowed) throw new Error(plan.reason)
  const groups = [...plan.consumed].reverse().map(ref => requireGroup(state, ref))
  const retained = plan.consumed.find(ref => ref.kind === kind && ref.id === plan.keepId)
  const inherited = retained ? requireGroup(state, retained) : groups[0]
  const notes = [...new Set(groups.map(group => group.notes ?? '').filter(userNotes))].join('\n\n')
  const provenance = [...new Set(groups.map(group => group.provenance ?? '').filter(Boolean))].join('\n\n')
  const id = plan.keepId ?? freshGroupId(relationTable(state, kind))
  for (const ref of plan.consumed) consume(state, ref)
  detach(state, kind, plan.selection.selected)
  write(state, kind, id, plan.selection.selected, {
    name: inherited?.name,
    notes,
    provenance,
    nameSource: inherited && 'nameSource' in inherited ? inherited.nameSource : undefined,
    createdAt: inherited?.createdAt,
  })
  return {kind, id}
}

// Constructed by the same projection that builds the index. Settings and cached
// evidence may change without rebuilding the cards or their membership lists.
export function createDropPreview(state: RelationData, memberships: Memberships) {
  return function previewDrop(
    source: DragItem, target: GroupRef, threshold: number, cachedEvidence?: (terms: string[]) => boolean,
  ): DropPreview {
    const selection = selectDrop(state, source, target)
    const choices = {} as DropPreview['choices']
    const recommended: GroupKind[] = []
    for (const kind of RELATION_KINDS) {
      const plan = planDrop(state, selection, kind, memberships)
      if (!plan.allowed) {
        choices[kind] = plan
        continue
      }
      // The UI needs the feedback, never the mutable commit plan or its member lists.
      const { wordId, sourceIds, targetIds, selected } = plan.selection
      const action = wordId ? (plan.keepId ? 'join' : 'create') :
        target.kind === 'isolated' && plan.keepId ? 'join' : 'merge'
      const effect = source.wordId && source.ref.kind !== 'isolated' && !plan.movesMember ? 'copy' : 'move'
      choices[kind] = { allowed: true, action, effect }

      if (kind === 'shape') {
        if (sourceIds.length * targetIds.length <= 64 && sourceIds.every(id => targetIds.some(other => {
          if (id === other) return false
          return shapeScore(prepareSpelling(state.words[id]), prepareSpelling(state.words[other]), threshold)
        }))) recommended.push('shape')
      } else if (kind === 'synonym') {
        const recorded = affectedGroups(state, 'synonym', selected, memberships).some(group =>
          group.wordIds.length >= selected.size && group.wordIds.filter(id => selected.has(id)).length === selected.size)
        if (recorded || cachedEvidence?.(Array.from(selected, id => state.words[id].text))) recommended.push('synonym')
      }
    }
    return { choices, recommended }
  }
}

interface GroupInput {
  kind?: GroupKind
  name: string
  notes: string
  wordIds: string[]
  nameSource?: 'auto' | 'manual'
}

/** Write the edited relation. Only the transaction reconciles final memberships. */
export function saveGroup(state: GroupDraft, ref: RelationTarget, input: GroupInput): GroupRef {
  const ids = new Set(input.wordIds)
  for (const id of ids) if (!state.words[id]) throw new Error('有单词已被删除，请重新选择')
  if (ids.size < 2) throw new Error('关系组至少需要两个单词')

  const kind = input.kind ?? (ref.kind === 'isolated' ? 'custom' : ref.kind)
  const source = ref.id && ref.kind !== 'isolated' ? { kind: ref.kind, id: ref.id } : undefined
  const old = source ? requireGroup(state, source) : undefined
  const keepsId = source && (source.kind === kind || !Object.hasOwn(relationTable(state, kind), source.id))
  const id = keepsId ? source.id : freshGroupId(relationTable(state, kind))
  if (source && source.kind !== kind) consume(state, source)
  detach(state, kind, ids, id)
  write(state, kind, id, ids, {
    ...old,
    name: input.name,
    notes: input.notes,
    nameSource: input.nameSource ?? (input.name.trim() ? 'manual' : 'auto'),
  })
  return { kind, id }
}
