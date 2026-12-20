import type { LibrarySnapshot } from '../types'
import { dayKey, localDayStart, localNoon } from './localCalendar'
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

/** Monday-first month. Older review dates can mark the calendar but never add to the activity totals. */
export function studyMonth(today: string, activity: Activity, stats?: Stats) {
  const date = localNoon(today)
  const year = date.getFullYear()
  const month = date.getMonth()
  const first = new Date(year, month, 1)
  const start = first.getTime()
  const end = new Date(year, month + 1, 1).getTime()
  const legacyDays = new Set<number>()
  if (stats) {
    for (const { lastSeen } of Object.values(stats)) {
      if (lastSeen && lastSeen >= start && lastSeen < end) legacyDays.add(new Date(lastSeen).getDate())
    }
  }

  const length = new Date(year, month + 1, 0).getDate()
  const days = Array.from({ length }, (_, index) => {
    const day = index + 1
    const local = new Date(year, month, day)
    const key = dayKey(local)
    const recorded = activity[key]
    const reviewed = !!stats && (!!recorded?.reviewed || legacyDays.has(local.getDate()))
    return { key, day, current: day === date.getDate(), added: !!recorded?.added, reviewed }
  })
  return { year, month: month + 1, firstColumn: ((first.getDay() + 6) % 7) + 1, days }
}

export const ACTIVITY_RANGES = [14, 30] as const

export function activityHistory(activity: Activity, today: string, range: (typeof ACTIVITY_RANGES)[number]) {
  const anchor = localNoon(today).getTime()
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
