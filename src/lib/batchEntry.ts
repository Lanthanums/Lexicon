import type { LibrarySnapshot, LibraryState } from '../types'
import { plainDefinition } from './definitionQuality'
import { availableSingletonId, groupIdSequence, memberWords } from './relations'
import { copyLibrary } from './libraryDefaults'
import { coreGloss, firstCoreGloss, groupTitle, titleWithoutKind } from './groupNames'
import { createEntryPlanner, isTie, type EntryEvidence, type EntryPlan } from './entryPlan'
import type { EntryBatch, EntryInput } from './entryLookup'
import { indexEntryWords, normalizeEntryText } from './entryText'

interface Candidate {
  id: string
  name?: string
  members: { id: string; text: string; gloss: string }[]
}

export type EntryReviewTask =
  | { kind: 'gloss'; words: { id: string; text: string }[] }
  | { kind: 'shape'; input: EntryInput; options: Candidate[]; changed: boolean }

export type EntryReviewAnswer =
  | { kind: 'gloss'; values: Record<string, string> }
  | { kind: 'group'; id: string }

export interface EntryOptions {
  signal: AbortSignal
  evidence: EntryEvidence
  review: (task: EntryReviewTask) => Promise<EntryReviewAnswer | undefined>
  planning: (position: number, text: string, verified: boolean) => () => void
}

interface BatchOptions extends EntryOptions {
  getCurrentState: () => LibrarySnapshot
  /** Return the publication itself. Listeners can publish another edit before this call returns. */
  commit: (draft: LibraryState) => EntryData
}

interface PlannedEntry {
  id: string
  input: EntryInput
  plan: EntryPlan
  shapeId: string
  now: number
  date: string
}

type EntryData = Pick<LibrarySnapshot, 'words' | 'groups' | 'synonymSets'>
type EntryDraft = Pick<LibraryState, keyof EntryData | 'activity'> & {
  readonly learning: Pick<LibrarySnapshot['learning'], 'enabled'> & Pick<LibraryState['learning'], 'addCount'>
}

// Validate every destination before writing a single word or membership.
function checkEntryTargets(draft: EntryData, { id, shapeId, plan }: PlannedEntry) {
  if (Object.hasOwn(draft.words, id) || (shapeId && !Object.hasOwn(draft.groups, shapeId))) {
    throw new Error('词库已发生变化，请重新确认归组')
  }
  for (const option of plan.near) {
    const group = option.groupId ? draft.synonymSets[option.groupId] : undefined
    if (option.ids.some(wid => !draft.words[wid]) || (option.groupId &&
        (!group || group.wordIds.length !== option.ids.length || group.wordIds.some(wid => !option.ids.includes(wid))))) {
      throw new Error('近义组已发生变化，请重试录入')
    }
  }
}

/** Preview and commit must apply exactly the same edits, including group IDs, order and activity. */
export function insertPlanned(draft: EntryDraft, entry: PlannedEntry, words = indexEntryWords(draft)) {
  const { id, input, plan, shapeId, now, date } = entry
  const text = normalizeEntryText(input.text)
  const existing = words.get(text)
  if (existing) return { id: existing.id, duplicate: true as const }
  checkEntryTargets(draft, entry)
  const groupId = shapeId || availableSingletonId(draft.groups, id)
  draft.words[id] = { ...structuredClone(input), id, groupId, addedAt: now }
  words.set(text, draft.words[id])
  draft.groups[groupId] ??= { id: groupId, wordIds: [], manual: false, createdAt: now }
  draft.groups[groupId].wordIds.push(id)
  const nearGroupIds: string[] = []
  const nextSynonymId = groupIdSequence(draft.synonymSets, 'near-' + id)
  for (const option of plan.near) {
    if (option.groupId) {
      const group = draft.synonymSets[option.groupId]
      group.wordIds = [...new Set([...group.wordIds, id])]
      nearGroupIds.push(group.id)
      continue
    }
    const sid = nextSynonymId()
    nearGroupIds.push(sid)
    const wordIds = [...option.ids, id]
    const name = firstCoreGloss(wordIds.map(wid => draft.words[wid]))
    draft.synonymSets[sid] = {
      id: sid, name, nameSource: 'auto', notes: '', provenance: option.note, wordIds, createdAt: now,
    }
  }
  const activity = draft.activity[date] ?? { added: 0, reviewed: 0 }
  draft.activity[date] = { ...activity, added: activity.added + 1 }
  if (draft.learning.enabled) draft.learning.addCount++
  return { id, duplicate: false as const, nearGroupIds }
}

interface ShapeChoice {
  id: string
  signature: string
}

// Ask once for a tie. A prior decision needs confirmation whenever the visible options
// change, even if the remaining candidates are no longer tied.
function selectShape(
  plan: EntryPlan, draft: EntryData, previous?: ShapeChoice,
): ShapeChoice | { id: string } | { options: Candidate[]; signature: string; changed: boolean } {
  if (!previous && !isTie(plan.shape)) return { id: plan.shape[0]?.id ?? '' }
  const options = plan.shape.map(({ id }) => {
    const group = draft.groups[id]
    const members = group.wordIds.map(wid => {
      const word = draft.words[wid]
      return { id: wid, text: word.text, gloss: coreGloss(word.gloss) }
    })
    return { id, name: group.name, members }
  })
  const signature = JSON.stringify(options)
  if (signature === previous?.signature) return previous
  return { options, signature, changed: !!previous }
}

interface EntryAttempt {
  entries: PlannedEntry[]
  joinedGroups: Set<string>
  duplicates: string[]
  missing: string[]
}

/** A later word can group with a previously isolated entry. Count the final memberships. */
function entryResult(saved: EntryData, published: EntryData, attempt: EntryAttempt) {
  const { entries, joinedGroups, duplicates, missing } = attempt
  const ids = new Set(entries.map(entry => entry.id))
  const nearCounts = new Map<string, number>()
  // A synchronous listener may have changed the table since this attempt was published.
  const candidates = saved.synonymSets === published.synonymSets
    ? Array.from(joinedGroups, id => saved.synonymSets[id])
    : Object.values(saved.synonymSets)
  const nearGroups = candidates.filter(group => {
    let matched = false
    for (const id of group.wordIds) {
      if (!ids.has(id)) continue
      matched = true
      nearCounts.set(id, (nearCounts.get(id) ?? 0) + 1)
    }
    return matched
  })
  let shapes = 0, isolated = 0
  const multiple: { id: string; text: string; count: number }[] = []
  for (const { id, input } of entries) {
    const joined = saved.groups[saved.words[id].groupId].wordIds.length > 1
    const count = nearCounts.get(id) ?? 0
    if (joined) shapes++
    else if (!count) isolated++
    if (count > 1) multiple.push({ id, text: input.text, count })
  }
  const nearIssue = entries.some(row => row.plan.nearIssue === 'verify') ? 'verify' :
    entries.some(row => row.plan.nearIssue) ? 'offline' : undefined
  return {
    added: entries.length, shapes, isolated, multiple, missing, duplicates: duplicates.length, nearIssue,
    synonymWords: nearCounts.size, synonymGroups: nearGroups.length,
    single: entries.length === 1 ? {
      text: entries[0].input.text,
      groups: nearGroups.map(group => titleWithoutKind(groupTitle('synonym', group, memberWords(saved.words, group.wordIds)))),
    } : undefined,
    target: multiple[0]?.id ?? entries[0]?.id ?? duplicates[0],
  }
}
export type EntryResult = ReturnType<typeof entryResult>

function applyGlosses(items: EntryBatch['items'], answer?: EntryReviewAnswer) {
  if (answer?.kind !== 'gloss') return false
  for (const item of items) {
    const definition = plainDefinition(item.text, answer.values[item.id])
    if (definition) item.input = { ...definition, source: 'manual' }
  }
  return true
}

// Replan after a change to the grouping inputs. Other changes can be preserved by replaying the same edits.
function commitIfCurrent(
  { getCurrentState, commit }: BatchOptions,
  baseline: LibrarySnapshot,
  entries: PlannedEntry[],
  draft?: LibraryState,
) {
  const live = getCurrentState()
  if (live.words !== baseline.words || live.groups !== baseline.groups ||
      live.synonymSets !== baseline.synonymSets || live.settings !== baseline.settings) return
  if (draft && entries.length) {
    if (live !== baseline) {
      draft = copyLibrary(live)
      const liveWords = indexEntryWords(draft)
      for (const entry of entries) insertPlanned(draft, entry, liveWords)
    }
    return commit(draft)
  }
  return live
}

/** One private draft per attempt, one synchronous commit after the last user or network wait. */
export async function saveEntryBatch(batch: EntryBatch, options: BatchOptions): Promise<EntryResult | undefined> {
  const { signal, evidence, getCurrentState, review, planning } = options
  signal.throwIfAborted()
  const items = batch.items.map(item => ({ ...item }))
  let baseline = getCurrentState()
  let words = indexEntryWords(baseline)
  const missingGlosses = items.filter(item => !item.input && !words.has(item.text))
  if (missingGlosses.length) {
    const answer = await review({ kind: 'gloss', words: missingGlosses })
    signal.throwIfAborted()
    if (!applyGlosses(missingGlosses, answer)) return
  }

  const choices = new Map<string, ShapeChoice>()
  while (!signal.aborted) {
    // This index also tracks staged words. Discard it on every replan, even if
    // only settings changed and the published words are still the same object.
    const current = getCurrentState()
    if (current !== baseline) {
      baseline = current
      words = indexEntryWords(baseline)
    }
    let draft: LibraryState | undefined
    let planner: ReturnType<typeof createEntryPlanner> | undefined
    const excludedShape = new Set<string>()
    const attempt: EntryAttempt = { entries: [], joinedGroups: new Set(), duplicates: [], missing: [] }

    for (const [index, item] of items.entries()) {
      if (draft && index % 8 === 0) await new Promise(resolve => setTimeout(resolve, 0))
      signal.throwIfAborted()
      const existing = words.get(item.text)
      if (existing) { attempt.duplicates.push(existing.id); continue }
      const { id, input } = item
      if (!input) { attempt.missing.push(item.text); continue }

      draft ??= copyLibrary(baseline)
      planner ??= createEntryPlanner(draft, signal, evidence)
      const finish = planning(index + 1, item.text, planner.verified)
      const plan = await planner.planEntry(input, excludedShape).finally(finish)
      signal.throwIfAborted()
      let choice = selectShape(plan, draft, choices.get(id))
      if ('options' in choice) {
        const answer = await review({ kind: 'shape', input, options: choice.options, changed: choice.changed })
        signal.throwIfAborted()
        if (answer?.kind !== 'group') return
        choice = { id: answer.id, signature: choice.signature }
        choices.set(id, choice)
      }
      // Exclude explicit standalone decisions only. An automatic singleton can still pair with later words.
      if ('signature' in choice && choice.id === '') excludedShape.add(id)
      const entry = { id, input, plan, shapeId: choice.id, now: batch.startedAt + index, date: batch.date }
      const added = insertPlanned(draft, entry, words)
      if (added.duplicate) {
        attempt.duplicates.push(added.id)
        continue
      }
      for (const groupId of planner.include(draft.words[id], added.nearGroupIds)) attempt.joinedGroups.add(groupId)
      attempt.entries.push(entry)
    }

    const published = commitIfCurrent(options, baseline, attempt.entries, draft)
    if (published) return entryResult(getCurrentState(), published, attempt)
  }
}
