import { clampMasteryLevel, MAX_MASTERY_LEVEL, reviewDueAt, scheduleAnswer } from './memorySchedule'
import { dayKey, localDayStart } from './localCalendar'
import type { WordStats } from '../types/index'

// Model the existing schedule under on-time, correct answers and no new words.
export const FORECAST_DAYS = 7

export const MASTERY_RANGES = {
  unfamiliar: [0, 0],
  vague: [1, 2],
  mastered: [3, MAX_MASTERY_LEVEL - 1],
  familiar: [MAX_MASTERY_LEVEL, MAX_MASTERY_LEVEL],
} as const
export const REVIEW_RANGE = [MASTERY_RANGES.vague[0], MASTERY_RANGES.mastered[1]] as const
export type MasteryBand = keyof typeof MASTERY_RANGES
type MasteryDistribution = Record<MasteryBand, number> & { total: number }

export interface ForecastDay {
  /** local date key YYYY-MM-DD */
  key: string
  /** short axis label: 今天 / 明天 / M/D */
  label: string
  timestamp: number
  /** level 5 at the end of this day */
  familiar: number
  /** levels 1–4 at the end of this day */
  needsReview: number
  /** level 0 / never scheduled at the end of this day */
  unfamiliar: number
  /** always all words — kept explicit so the chart can prove conservation */
  total: number
  /** how many words this day's plan reviews */
  reviewed: number
}

interface ReviewForecast {
  days: ForecastDay[]
  totalWords: number
  scheduledWords: number
  unscheduledWords: number
  hasWords: boolean
  /** at least one word has a due date (explicit or inferable) */
  hasPlan: boolean
  /** scheduled reviews that fall inside the seven-day window */
  dueWithinHorizon: number
  assumption: string
}

interface ForecastOptions {
  now?: number
  /** 1–14, defaults to 7 */
  days?: number
}

function masteryBandOf(value: number): MasteryBand {
  if (value <= MASTERY_RANGES.unfamiliar[1]) return 'unfamiliar'
  if (value <= MASTERY_RANGES.vague[1]) return 'vague'
  if (value <= MASTERY_RANGES.mastered[1]) return 'mastered'
  return 'familiar'
}

function labelFor(timestamp: number, today: number): string {
  if (timestamp === today) return '今天'
  if (timestamp === localDayStart(today, 1)) return '明天'
  const date = new Date(timestamp)
  return `${date.getMonth() + 1}/${date.getDate()}`
}

const FORECAST_ASSUMPTION =
  '推演假设：按现有到期计划复习且全部答对，不新增词。没有复习计划的词保持原等级；曲线反映调度规则，不代表真实记忆保持率。'

// Legacy imports accept fractional levels. Only the initial chart rounds them.
// Keep the historical closed interval for subsequent simulated answers.
function forecastBand(level: number) {
  if (level >= MAX_MASTERY_LEVEL) return 'familiar'
  if (level >= REVIEW_RANGE[0] && level <= REVIEW_RANGE[1]) return 'needsReview'
  return 'unfamiliar'
}

interface ScheduledWord {
  stat: WordStats
  dueAt: number
  band: ReturnType<typeof forecastBand>
}

/** A single read of the current library supplies both charts. Clock ticks only rerun the simulation. */
export function createReviewPlan(
  words: Readonly<Record<string, unknown>>,
  stats: Readonly<Record<string, WordStats>>,
) {
  const scheduled: ScheduledWord[] = []
  const distribution: MasteryDistribution = {
    unfamiliar: 0,
    vague: 0,
    mastered: 0,
    familiar: 0,
    total: 0,
  }
  for (const id of Object.keys(words)) {
    const stat = stats[id]
    const level = clampMasteryLevel(stat?.level)
    distribution[masteryBandOf(level)]++
    distribution.total++
    const dueAt = reviewDueAt(stat)
    if (dueAt !== undefined) scheduled.push({ stat, dueAt, band: forecastBand(level) })
  }

  function forecast({
    now = Date.now(),
    days: length = FORECAST_DAYS,
  }: ForecastOptions = {}): ReviewForecast {
    const dayCount = Math.max(1, Math.min(14, Math.floor(length)))
    const today = localDayStart(now)
    const horizonEnd = localDayStart(today, dayCount) - 1
    // Words outside the horizon contribute to totals without participating in simulated answers.
    const pending: ScheduledWord[] = []
    for (const item of scheduled) {
      if (item.dueAt <= horizonEnd) pending.push({ ...item })
    }

    const counts = {
      familiar: distribution.familiar,
      needsReview: distribution.vague + distribution.mastered,
      unfamiliar: distribution.unfamiliar,
    }
    const days: ForecastDay[] = []
    for (let index = 0; index < dayCount; index++) {
      const dayStart = localDayStart(today, index)
      const dayEnd = localDayStart(today, index + 1) - 1
      let reviewed = 0
      for (const item of pending) {
        if (item.dueAt > dayEnd) continue
        const next = scheduleAnswer(item.stat, true, Math.max(now, dayStart))
        counts[item.band]--
        item.band = forecastBand(next.level)
        counts[item.band]++
        item.stat = next
        item.dueAt = next.dueAt
        reviewed++
      }
      days.push({
        key: dayKey(new Date(dayStart)),
        label: labelFor(dayStart, today),
        timestamp: dayStart,
        familiar: counts.familiar,
        needsReview: counts.needsReview,
        unfamiliar: counts.unfamiliar,
        total: distribution.total,
        reviewed,
      })
    }

    return {
      days,
      totalWords: distribution.total,
      scheduledWords: scheduled.length,
      unscheduledWords: distribution.total - scheduled.length,
      hasWords: distribution.total > 0,
      hasPlan: scheduled.length > 0,
      dueWithinHorizon: pending.length,
      assumption: FORECAST_ASSUMPTION,
    }
  }

  return { distribution: Object.freeze(distribution), forecast }
}
