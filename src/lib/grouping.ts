import type { DragItem, GroupKind, GroupRef, LibraryState, SynonymSet, WordGroup } from '../types/index'
import { RELATION_KINDS } from '../types'
import { RELATION_LABELS, storedGroupName, userNotes } from './groupNames'
import { prepareSpelling, shapeScore } from './similarity'
import { readRelation, relationTable, sameGroup, type RelationData, type RelationTarget } from './relations'

export function dropKindAt(position: number, active: GroupKind | null): GroupKind {
  // Use the settled widths. An active zone keeps a wider hit area as the
  // animation runs, so a stationary pointer cannot cause a selection loop.
  const first = active === null ? 1 / 3 : active === 'shape' ? .5 : .25
  const second = active === null ? 2 / 3 : active === 'custom' ? .5 : .75
  return RELATION_KINDS[position < first ? 0 : position < second ? 1 : 2]
}

type Group = WordGroup | SynonymSet
const uid=()=>crypto.randomUUID()

function requireGroup(state: LibraryState, ref: GroupRef): Group
function requireGroup(state: RelationData, ref: GroupRef): NonNullable<ReturnType<typeof readRelation>>
function requireGroup(state: RelationData, ref: GroupRef) {
  if(ref.kind==='isolated')throw new Error('请选择一个关系组')
  const group=readRelation(state, ref)
  if(!group)throw new Error('这个分组已发生变化，请重试')
  return group
}
function members(state:RelationData,ref:GroupRef):string[] {
  if(ref.kind==='isolated') {if(!state.words[ref.id])throw new Error('这个单词已不存在');return [ref.id]}
  const ids=requireGroup(state,ref).wordIds
  if(ids.length < 2 || ids.some(id=>!state.words[id]))throw new Error('分组成员已改变，请重试')
  return [...ids]
}
function detach(state:LibraryState,kind:GroupKind,ids:string[],except?:string) {
  if (kind === 'synonym') return
  const selected=new Set(ids)
  for(const group of Object.values(relationTable(state,kind))) {
    if(group.id!==except)group.wordIds=group.wordIds.filter(id=>!selected.has(id))
  }
}
function consume(state:LibraryState,ref:GroupRef,wordId?:string) {
  if(ref.kind==='isolated')return
  const group=requireGroup(state,ref)
  if(wordId)group.wordIds=group.wordIds.filter(id=>id!==wordId)
  else delete relationTable(state,ref.kind)[ref.id]
}
export function removeGroupMember(state: LibraryState, ref: GroupRef, wordId: string): void {
  const group = requireGroup(state, ref)
  if (!state.words[wordId] || !group.wordIds.includes(wordId)) throw new Error('这个单词已不在本组中')
  consume(state, ref, wordId)
}
function write(state:LibraryState,kind:GroupKind,id:string,ids:string[],source:Partial<SynonymSet&WordGroup>) {
  const name = storedGroupName(state, kind, ids, source)
  const common={id,wordIds:[...new Set(ids)],createdAt:source.createdAt??Date.now(),notes:source.notes??'',provenance:source.provenance}
  if(kind==='shape')state.groups[id]={...common,name:name||undefined,manual:true,kind:'confusable'}
  else {
    const value:SynonymSet={...common,name,nameSource:source.nameSource??(name?'manual':'auto')}
    if(kind==='synonym')state.synonymSets[id]=value
    else (state.customSets??={})[id]=value
  }
}

type DropAction = 'join' | 'create' | 'merge' | 'extend'
type AllowedDrop = {
  allowed: true
  action: DropAction
  wordIds: string[]
  keepId?: string
  consumed: GroupRef[]
  movedFrom?: GroupRef
  preview: string
}
type DropPlan = AllowedDrop | {allowed: false; preview: string}

export interface DropPreview {
  plans: Record<GroupKind, DropPlan>
  recommended: GroupKind[]
}

type Memberships = Readonly<Record<string, readonly GroupRef[]>>

/** Preview reuses the displayed snapshot's index. A commit always checks the live draft itself. */
function affectedGroups(state: RelationData, kind: GroupKind, ids: string[], memberships?: Memberships) {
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

/** A single-word drop preserves group cards; whole-card drops combine the participating groups. */
function planDrop(
  state: RelationData, source: DragItem, target: GroupRef, kind: GroupKind, memberships?: Memberships,
): DropPlan {
  const from = source.ref
  if (sameGroup(from, target)) return {allowed: false, preview: '原卡片'}
  let fromIds: string[], targetIds: string[]
  try {
    fromIds = members(state, from)
    targetIds = members(state, target)
  } catch {
    return {allowed: false, preview: '卡片已变化'}
  }
  const wordId = source.wordId ?? (from.kind === 'isolated' ? from.id : undefined)
  if (wordId && !fromIds.includes(wordId)) return {allowed: false, preview: '单词已移出'}
  if (wordId && target.kind === kind && targetIds.includes(wordId)) return {allowed: false, preview: '已在当前组'}
  const wordIds = [...new Set([...targetIds, ...(wordId ? [wordId] : fromIds)])]
  if (wordIds.length < 2) return {allowed: false, preview: '需要两个不同的词'}

  const consumed = wordId ? [target].filter(ref => ref.kind === kind) :
    [from, target].filter(ref => ref.kind !== 'isolated')
  const keepId = target.kind === kind ? target.id : !wordId && from.kind === kind ? from.id : undefined
  const action = wordId ? (keepId ? 'join' : 'create') : target.kind === 'isolated' && keepId ? 'extend' : 'merge'
  const groupLabel = RELATION_LABELS[kind]
  const selectedIds = new Set(wordIds)
  let movedFrom: GroupRef | undefined
  for (const group of affectedGroups(state, kind, wordIds, memberships)) {
    if (group.wordIds.length < 2 || consumed.some(ref => ref.kind === kind && ref.id === group.id)) continue
    const overlapping = group.wordIds.filter(id => selectedIds.has(id))
    if (overlapping.length === wordIds.length && group.wordIds.length === wordIds.length) {
      return {allowed: false, preview: '已有相同分组'}
    }
    if (kind === 'synonym' || !overlapping.length) continue
    if (!wordId || overlapping.some(id => id !== wordId)) {
      return {allowed: false, preview: `其他${groupLabel}会受影响`}
    }
    movedFrom = {kind, id: group.id}
  }

  let preview: string
  if (action === 'join') preview = '加入当前组'
  else if (action === 'extend') preview = '独立词加入原组'
  else if (action === 'merge') preview = consumed.length === 2 ? '合并并替换两组' : '成组并替换原组'
  else preview = target.kind === 'isolated' ? '创建新组' : '与目标组成员另建'
  if (movedFrom) preview += ` · 移出原${groupLabel}`
  const preservesGroup = [from, target].some(ref => ref.kind !== 'isolated' &&
    !consumed.some(group => sameGroup(ref, group)) && (!movedFrom || !sameGroup(ref, movedFrom)))
  if (wordId && preservesGroup && !movedFrom) preview += ' · 保留已有组'
  return {allowed: true, action, wordIds, keepId, consumed, movedFrom, preview}
}

/** Recheck the preview against the private draft. The transaction reconciles memberships once. */
export function mergeGroups(state: LibraryState, source: DragItem, target: GroupRef, kind: GroupKind): GroupRef {
  const plan = planDrop(state, source, target, kind)
  if (!plan.allowed) throw new Error(plan.preview)
  const groups = [...plan.consumed].reverse().map(ref => requireGroup(state, ref))
  const retained = plan.consumed.find(ref => ref.kind === kind && ref.id === plan.keepId)
  const inherited = retained ? requireGroup(state, retained) : groups[0]
  const notes = [...new Set(groups.map(group => group.notes ?? '').filter(userNotes))].join('\n\n')
  const provenance = [...new Set(groups.map(group => group.provenance ?? '').filter(Boolean))].join('\n\n')
  const id = plan.keepId ?? uid()
  if (plan.movedFrom) consume(state, plan.movedFrom, source.wordId ?? source.ref.id)
  for (const ref of plan.consumed) consume(state, ref)
  detach(state, kind, plan.wordIds)
  write(state, kind, id, plan.wordIds, {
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
    const plans = Object.fromEntries(
      RELATION_KINDS.map(kind => [kind, planDrop(state, source, target, kind, memberships)]),
    ) as DropPreview['plans']
    const recommended: GroupKind[] = []
    const shape = plans.shape
    if (shape.allowed) {
      const sourceIds = source.wordId ? [source.wordId] : members(state, source.ref)
      const targetIds = members(state, target)
      if (sourceIds.length * targetIds.length <= 64 && sourceIds.every(id => targetIds.some(other => {
        if (id === other) return false
        return shapeScore(prepareSpelling(state.words[id]), prepareSpelling(state.words[other]), threshold)
      }))) recommended.push('shape')
    }
    const synonym = plans.synonym
    if (synonym.allowed) {
      const ids = new Set(synonym.wordIds)
      const recorded = affectedGroups(state, 'synonym', synonym.wordIds, memberships).some(group =>
        group.wordIds.length >= ids.size && group.wordIds.filter(id => ids.has(id)).length === ids.size)
      if (recorded || cachedEvidence?.(synonym.wordIds.map(id => state.words[id].text))) recommended.push('synonym')
    }
    return { plans, recommended }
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
export function saveGroup(state: LibraryState, ref: RelationTarget, input: GroupInput): GroupRef {
  const ids = [...new Set(input.wordIds)]
  if (ids.some(id => !state.words[id])) throw new Error('有单词已被删除，请重新选择')
  if (ids.length < 2) throw new Error('关系组至少需要两个单词')

  const kind = input.kind ?? (ref.kind === 'isolated' ? 'custom' : ref.kind)
  const source = ref.id && ref.kind !== 'isolated' ? { kind: ref.kind, id: ref.id } : undefined
  const old = source ? requireGroup(state, source) : undefined
  const keepsId = source && (source.kind === kind || !Object.hasOwn(relationTable(state, kind), source.id))
  const id = keepsId ? source.id : uid()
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
