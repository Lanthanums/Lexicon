import { prepareSpelling, SHAPE_THRESHOLD, similarityScore, wordPartition } from './similarity'
import type { LearningState, LearningTrace, LibrarySnapshot, Word } from '../types'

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

const ADD_INTERVAL = 50
const SAMPLE_SIZE = 300
const TRACE_LIMIT = 20
const NOTIFY_DELTA = 0.02

export function learningProgress(addCount: number) {
  return { cycle: Math.floor(addCount / ADD_INTERVAL), untilNext: ADD_INTERVAL - addCount % ADD_INTERVAL }
}

export function thresholdRequest(state: LibrarySnapshot): ThresholdRequest {
  return {
    words: Object.values(state.words).slice(-SAMPLE_SIZE)
      .map(({ groupId, text, phonetic }) => ({ groupId, text, phonetic })),
    threshold: state.settings.threshold,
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

/**
 * Threshold learner: treats the *current* grouping (including the user's
 * manual groups, which encode real intent) as ground truth, then searches
 * 0.50–0.95 for the threshold whose clustering best reproduces it
 * (pairwise F1). Ties break toward the current threshold.
 *
 * Similarity between every word pair is computed once; each candidate
 * threshold then only does union-find over the matrix, so this stays fast
 * for a few hundred words.
 */
export function suggestThreshold(
  words: ThresholdWord[],
  current: number,
): ThresholdSuggestion | null {
  const n = words.length
  if (n < 8) return null

  // ground truth: same groupId
  const groupOf = words.map((w) => w.groupId)
  let positivePairs = 0
  for (let i = 0; i < n; i++)
    for (let j = i + 1; j < n; j++)
      if (groupOf[i] === groupOf[j]) positivePairs++
  if (positivePairs === 0) return null // no multi-word groups: nothing to learn

  // pairwise similarity, computed once
  // Store each upper-triangle row in iteration order. Homophones already score 1.
  const spellings = words.map(prepareSpelling)
  const scores = new Float64Array((n * (n - 1)) / 2)
  let index = 0
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      scores[index++] = similarityScore(spellings[i], spellings[j], SHAPE_THRESHOLD.min)
    }
  }

  let bestT = current
  let bestF1 = -1
  const { min, max, step } = SHAPE_THRESHOLD
  for (let t = min; t <= max + step / 100; t += step) {
    const { find, union } = wordPartition(n)
    // Manual groups are the learning signal and must be free to split here.
    index = 0
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        if (scores[index++] >= t) union(i, j)
      }
    }

    let tp = 0
    let fp = 0
    let fn = 0
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        const predSame = find(i) === find(j)
        const trueSame = groupOf[i] === groupOf[j]
        if (predSame && trueSame) tp++
        else if (predSame) fp++
        else if (trueSame) fn++
      }
    }
    const f1 = tp === 0 ? 0 : (2 * tp) / (2 * tp + fp + fn)
    // prefer higher F1; on near-ties stay closer to the current threshold
    if (f1 > bestF1 + 1e-9 || (Math.abs(f1 - bestF1) <= 1e-9 && Math.abs(t - current) < Math.abs(bestT - current))) {
      bestF1 = f1
      bestT = Math.round(t * 100) / 100
    }
  }

  return { suggested: bestT, f1: bestF1, positivePairs }
}
