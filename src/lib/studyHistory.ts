import type { LibrarySnapshot } from '../types'
import { dayKey, localDayStart } from './localCalendar'
import { reviewTier } from './memorySchedule'

type Activity = LibrarySnapshot['activity']
type Stats = LibrarySnapshot['stats']

export function reviewCounts(words: readonly { id: string }[], stats: Stats, now: number) {
  let unstudied = 0, due = 0
  for (const { id } of words) {
    const tier = reviewTier(stats[id], now)
    if (tier === 0) due++
    else if (tier === 1) unstudied++
  }
  return { unstudied, due }
}

/** Older libraries can have review dates without activity counters. Mark the calendar without inventing counts. */
export function reviewedDates(activity: Activity, stats: Stats) {
  const dates = new Set<string>()
  for (const [key, day] of Object.entries(activity)) if (day.reviewed) dates.add(key)
  for (const stat of Object.values(stats)) if (stat.lastSeen) dates.add(dayKey(new Date(stat.lastSeen)))
  return dates
}

export const ACTIVITY_RANGES = [14, 30] as const

export function activityHistory(activity: Activity, today: string, range: (typeof ACTIVITY_RANGES)[number]) {
  const anchor = new Date(today + 'T12:00:00').getTime()
  let totalAdded = 0, totalReviewed = 0, activeDays = 0
  const days = Array.from({ length: range }, (_, index) => {
    const offset = index + 1 - range
    const date = new Date(localDayStart(anchor, offset))
    const key = dayKey(date)
    const { added = 0, reviewed = 0 } = activity[key] ?? {}
    totalAdded += added
    totalReviewed += reviewed
    if (added || reviewed) activeDays++
    const label = offset ? `${date.getMonth() + 1}/${date.getDate()}` : '今天'
    return { key, label, added, reviewed }
  })
  return { days, totalAdded, totalReviewed, activeDays }
}
