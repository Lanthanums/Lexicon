import { isRecord, type LibrarySnapshot, type LibraryState, type WordStats } from '../types/index'
import { dayKey } from './localCalendar'

export const DAY = 86_400_000
// A saved plan can predate the lower bound used after an answer.
const STABILITY_DAYS = Object.freeze({ legacyMin: 0.1, answerMin: 0.25, max: 365 })
const DIFFICULTY = Object.freeze({ min: 1, initial: 5, max: 10 })

const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n))
const LEGACY_DAYS = [1, 3, 7, 14, 30, 60] as const
export const MAX_MASTERY_LEVEL = LEGACY_DAYS.length - 1

export function isMemoryPlan(value: unknown): value is NonNullable<WordStats['memory']> {
  if (!isRecord(value)) return false
  const { stability, difficulty, lapses } = value
  return typeof stability === 'number' && stability >= STABILITY_DAYS.legacyMin && stability <= STABILITY_DAYS.max &&
    typeof difficulty === 'number' && difficulty >= DIFFICULTY.min && difficulty <= DIFFICULTY.max &&
    typeof lapses === 'number' && Number.isInteger(lapses) && lapses >= 0
}

export function clampMasteryLevel(level: number | undefined): number {
  return level !== undefined && Number.isFinite(level) ? clamp(Math.round(level), 0, MAX_MASTERY_LEVEL) : 0
}

/** Exponential forgetting: stability is the number of days to 90% recall.
 * A deliberately small, transparent model; not a fitted FSRS model. */
export function stabilityOf(stat?: WordStats): number {
  if (stat?.memory) return stat.memory.stability
  if (stat?.lastSeen && stat.dueAt && stat.dueAt > stat.lastSeen)
    return clamp((stat.dueAt - stat.lastSeen) / DAY, STABILITY_DAYS.legacyMin, STABILITY_DAYS.max)
  return LEGACY_DAYS[clampMasteryLevel(stat?.level)]
}

export function recallProbability(stat?: WordStats, now = Date.now()): number {
  if (!stat?.lastSeen) return 0
  return Math.exp(Math.log(.9) * Math.max(0, now - stat.lastSeen) / DAY / stabilityOf(stat))
}

/** An explicit valid plan wins; older plans can be derived from the last review. */
export function reviewDueAt(stat?: WordStats): number | undefined {
  if (!stat) return undefined
  if (stat.dueAt !== undefined && Number.isFinite(stat.dueAt)) return stat.dueAt
  if (stat.lastSeen !== undefined && Number.isFinite(stat.lastSeen)) {
    return stat.lastSeen + stabilityOf(stat) * DAY
  }
  return undefined
}

/** Due words, then new words, then optional advance practice. */
export function reviewTier(stat?: WordStats, now = Date.now()): number {
  if (!stat?.lastSeen) return 1
  return (reviewDueAt(stat) ?? now) <= now ? 0 : 2
}

function reviewWeight(stat?: WordStats, now = Date.now()): number {
  return 1 + (1 - recallProbability(stat, now)) * 12 + (stat?.lastResult === false ? 3 : 0)
}

export function scheduleAnswer(
  previous: WordStats | undefined, correct: boolean, now = Date.now(),
): WordStats & { dueAt: number } {
  const old = previous ?? { correct: 0, wrong: 0, level: 0 }
  const difficulty = clamp(
    (old.memory?.difficulty ?? DIFFICULTY.initial) + (correct ? -0.2 : 0.8),
    DIFFICULTY.min, DIFFICULTY.max,
  )
  const elapsed = old.lastSeen ? Math.max(0, now - old.lastSeen) / DAY : 0
  const oldStability = stabilityOf(old)
  // Repeating immediately is practice, not evidence for a longer interval.
  const growth = elapsed >= Math.max(.25, oldStability * .2)
    ? 1 + (11 - difficulty) / 5 * (.7 + 2 * (1 - recallProbability(old, now))) : 1
  const next = correct ? (old.lastSeen ? oldStability * growth : 1) : oldStability * 0.35
  const stability = clamp(next, STABILITY_DAYS.answerMin, STABILITY_DAYS.max)
  return {
    ...old, correct: old.correct + Number(correct), wrong: old.wrong + Number(!correct),
    level: clamp(old.level + (correct ? 1 : -1), 0, MAX_MASTERY_LEVEL), lastSeen: now, lastResult: correct,
    dueAt: now + (correct ? stability * DAY : 5 * 60_000),
    memory: { stability, difficulty, lapses: (old.memory?.lapses ?? 0) + Number(!correct) },
  }
}

/** A manual rating changes the plan, never the answer counters. */
export function rateMastery(previous: WordStats | undefined, level: number, now = Date.now()): WordStats {
  const old = previous ?? { correct: 0, wrong: 0, level: 0 }
  const rating = clampMasteryLevel(level)
  const stability = LEGACY_DAYS[rating]
  return {
    ...old, level: rating, lastSeen: rating ? now : old.lastSeen, dueAt: rating ? now + stability * DAY : now,
    memory: { stability, difficulty: old.memory?.difficulty ?? DIFFICULTY.initial, lapses: old.memory?.lapses ?? 0 },
  }
}

export interface ReviewResult {
  wordId: string
  correct: boolean
}

/** A single question may grade a whole set. Keep per-word order and publish one consistent snapshot. */
export function recordReviews(state: LibrarySnapshot, results: readonly ReviewResult[], clock = Date.now): LibrarySnapshot {
  let stats: LibraryState['stats'] | undefined
  let activity: LibraryState['activity'] | undefined
  for (const { wordId, correct } of results) {
    if (!Object.hasOwn(state.words, wordId)) continue
    stats ??= { ...state.stats }
    activity ??= { ...state.activity }
    const at = clock()
    stats[wordId] = scheduleAnswer(stats[wordId], correct, at)
    const today = dayKey(new Date(at))
    const day = activity[today] ?? { added: 0, reviewed: 0 }
    activity[today] = { ...day, reviewed: day.reviewed + 1 }
  }
  return stats && activity ? { ...state, stats, activity } : state
}

/** Freeze priorities at the start of a draw. Preserve input order inside each tier for deterministic sampling. */
export function pickScheduled<T>(
  items: readonly T[], statsOf: (item: T) => readonly (WordStats | undefined)[],
  n: number, now = Date.now(), random = Math.random,
): T[] {
  if (!(n > 0)) return []
  const tiers: { item: T; weight: number }[][] = [[], [], []]
  for (const item of items) {
    let tier = 2
    let weight = 1
    for (const stat of statsOf(item)) {
      tier = Math.min(tier, reviewTier(stat, now))
      weight = Math.max(weight, reviewWeight(stat, now))
    }
    tiers[tier].push({ item, weight })
  }

  const result: T[] = []
  for (const pool of tiers) {
    if (!pool.length || result.length >= n) continue
    const unit = pool[0].weight
    const uniform = Number.isInteger(unit) && pool.every(entry => entry.weight === unit)
    while (pool.length && result.length < n) {
      // Equal integer weights have exact totals. Each upper edge belongs to the
      // preceding item, and a roll of zero still selects the first item.
      // Fractional weights require the original order of addition and subtraction.
      const total = uniform ? unit * pool.length : pool.reduce((sum, entry) => sum + entry.weight, 0)
      let roll = random() * total
      const hit = uniform
        ? pool[Math.max(0, Math.floor((Math.ceil(roll) - 1) / unit))]
        : pool.find(entry => (roll -= entry.weight) <= 0)
      const chosen = hit ?? pool[pool.length - 1]
      result.push(chosen.item)
      // Repeated candidates consume their first occurrence, including in historical pools.
      pool.splice(pool.findIndex(entry => entry.item === chosen.item), 1)
    }
  }
  return result
}
