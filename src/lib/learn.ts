import { isShapeThreshold, prepareSpelling, SHAPE_THRESHOLD, similarityScore, wordPartition } from './similarity'
import { isRecord, type LearningState, type LearningTrace, type LibrarySnapshot, type Word } from '../types'

type ThresholdWord = Pick<Word, 'groupId' | 'text' | 'phonetic'>

export interface ThresholdRequest {
  words: ThresholdWord[]
  threshold: number
}

export interface ThresholdSuggestion {
  suggested: number
  /** pairwise F1 of the suggested threshold against the current grouping */
  f1: number
  /** number of same-group word pairs the learner could learn from */
  positivePairs: number
}

/** Only new worker results use today's bounds. Imported traces keep their historical values. */
export function readThresholdSuggestion(value: unknown): ThresholdSuggestion | null {
  if (value === null) return null
  if (isRecord(value)) {
    const { suggested, f1, positivePairs } = value
    if (isShapeThreshold(suggested) && typeof f1 === 'number' && f1 >= 0 && f1 <= 1 &&
        typeof positivePairs === 'number' && Number.isSafeInteger(positivePairs) && positivePairs > 0) {
      return { suggested, f1, positivePairs }
    }
  }
  throw new Error('阈值学习结果无效')
}

const ADD_INTERVAL = 50
const SAMPLE_SIZE = 300
const TRACE_LIMIT = 20
const NOTIFY_DELTA = 0.02

export function learningProgress(addCount: number) {
  return { cycle: Math.floor(addCount / ADD_INTERVAL), untilNext: ADD_INTERVAL - addCount % ADD_INTERVAL }
}

export function thresholdRequest(state: LibrarySnapshot, active?: ThresholdRequest): ThresholdRequest {
  const words = Object.values(state.words).slice(-SAMPLE_SIZE)
  const { threshold } = state.settings
  // A draft always copies the word table. A changed note, gloss or word outside
  // the sample does not change the learner's input or invalidate its reply.
  if (active && active.threshold === threshold && active.words.length === words.length &&
      active.words.every(({ groupId, text, phonetic }, index) => {
        const word = words[index]
        return groupId === word.groupId && text === word.text && phonetic === word.phonetic
      })) return active
  return {
    words: words.map(({ groupId, text, phonetic }) => ({ groupId, text, phonetic })),
    threshold,
  }
}

export function recordSuggestion(
  learning: LibrarySnapshot['learning'], request: ThresholdRequest, result: ThresholdSuggestion | null, now = Date.now(),
): LearningState {
  const { words, threshold } = request
  const trace: LearningTrace = {
    id: now.toString(36) + Math.random().toString(36).slice(2, 8),
    at: now,
    previous: threshold,
    suggested: result?.suggested ?? threshold,
    f1: result?.f1 ?? 0,
    wordCount: words.length,
    groupCount: new Set(words.map(w => w.groupId)).size,
    applied: false,
    ack: !(result && Math.abs(result.suggested - threshold) >= NOTIFY_DELTA),
  }
  return { ...learning, traces: [trace, ...learning.traces].slice(0, TRACE_LIMIT) }
}

/** Each earlier member of a cluster forms one pair with the next member. */
function countPairs(groups: readonly (string | number)[]) {
  let pairs = 0
  const sizes = new Map<string | number, number>()
  for (const id of groups) {
    const size = sizes.get(id) ?? 0
    pairs += size
    sizes.set(id, size + 1)
  }
  return pairs
}

// A correct pair shares both its predicted component and its actual group.
// F1 = twice the correct pairs divided by all predicted plus all actual pairs.
function scoreGroups(actual: string[], positivePairs: number, find: (i: number) => number) {
  const predicted = actual.map((_, i) => find(i))
  const joint = actual.map((group, i) => `${predicted[i]}:${group}`)
  return (2 * countPairs(joint)) / (positivePairs + countPairs(predicted))
}

/** Learn from all groups, including manual ones. Each pair joins at its highest matching threshold. */
export function suggestThreshold(
  words: ThresholdWord[],
  current: number,
): ThresholdSuggestion | null {
  const n = words.length
  if (n < 8) return null

  const groupOf = words.map(w => w.groupId)
  const positivePairs = countPairs(groupOf)
  if (!positivePairs) return null

  const { min, max, step } = SHAPE_THRESHOLD
  const spellings = words.map(prepareSpelling)
  // Generate in the persisted search order to preserve floating-point boundaries and tie breaks.
  const choices: { threshold: number; edges: [number, number][]; f1: number }[] = []
  for (let threshold = min; threshold <= max + step / 100; threshold += step) {
    choices.push({ threshold, edges: [], f1: 0 })
  }
  const descending = [...choices].reverse()
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const score = similarityScore(spellings[i], spellings[j], min)
      if (score >= min) descending.find(c => c.threshold <= score)?.edges.push([i, j])
    }
  }

  // Lowering a threshold only adds edges, so one partition serves the full search.
  const { find, union } = wordPartition(n)
  let score = 0
  for (const choice of descending) {
    for (const [i, j] of choice.edges) union(i, j)
    if (choice.edges.length) score = scoreGroups(groupOf, positivePairs, find)
    choice.f1 = score
  }

  let bestT = current
  let bestF1 = -1
  for (const { threshold: t, f1 } of choices) {
    // prefer higher F1; on near-ties stay closer to the current threshold
    if (f1 > bestF1 + 1e-9 || (Math.abs(f1 - bestF1) <= 1e-9 && Math.abs(t - current) < Math.abs(bestT - current))) {
      bestF1 = f1
      bestT = Math.round(t * 100) / 100
    }
  }

  return { suggested: bestT, f1: bestF1, positivePairs }
}
