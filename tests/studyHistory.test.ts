import assert from 'node:assert/strict'
import { test } from 'node:test'
import { activityHistory, reviewCounts, studyMonth } from '../src/lib/studyHistory'
import { dayKey, localDayStart } from '../src/lib/localCalendar'
import { DAY } from '../src/lib/memorySchedule'

const today = new Date(2024, 2, 1, 12).getTime()
const stat = { correct: 1, wrong: 0, level: 1 }
const activity = {
  '2024-02-01': { added: 5, reviewed: 0 },
  '2024-02-28': { added: 0, reviewed: 2 },
  '2024-03-01': { added: 3, reviewed: 4 },
  '2024-03-02': { added: 6, reviewed: 9 },
}

test('today separates due, unstudied and ahead-of-schedule words using the quiz priorities', () => {
  const words = ['a', 'b', 'c', 'd', 'e'].map(id => ({ id }))
  const stats = {
    b: { ...stat, lastSeen: today - 3 * DAY },
    c: { ...stat, lastSeen: today - 1, dueAt: today + 1 },
    d: { ...stat, lastSeen: today - 1, dueAt: today },
    e: { ...stat, level: 0, dueAt: today },
    removed: { ...stat, lastSeen: today - DAY, dueAt: today },
  }
  assert.deepEqual(reviewCounts(words, stats, today), { unstudied: 2, due: 2 })
  assert.deepEqual(reviewCounts(words, stats, today + 1), { unstudied: 2, due: 3 })
})

test('a legacy review marks the calendar but does not synthesize activity or double count actual reviews', () => {
  const stats = {
    a: { ...stat, lastSeen: localDayStart(today, -1) },
    b: { ...stat, lastSeen: today },
    c: stat,
  }
  const { days: february, firstColumn } = studyMonth('2024-02-29', activity, stats)
  assert.equal(firstColumn, 4)
  assert.equal(february.length, 29)
  assert.equal(february.find(d => d.current)?.day, 29)
  assert.deepEqual(february.filter(d => d.reviewed).map(d => d.key), ['2024-02-28', '2024-02-29'])
  const march = studyMonth('2024-03-01', activity, stats)
  assert.deepEqual(march.days.filter(d => d.reviewed).map(d => d.key), ['2024-03-01', '2024-03-02'])
  const { days, totalAdded, totalReviewed, activeDays } = activityHistory(activity, dayKey(new Date(today)), 14)
  assert.deepEqual([days.length, days[0].key], [14, '2024-02-17'])
  assert.deepEqual(days.at(-2), { key: '2024-02-29', label: '2/29', added: 0, reviewed: 0 })
  assert.deepEqual(days.at(-1), { key: '2024-03-01', label: '今天', added: 3, reviewed: 4 })
  assert.deepEqual([totalAdded, totalReviewed, activeDays], [3, 6, 2])
  const month = activityHistory(activity, '2024-03-01', 30)
  assert.equal(month.days[0].key, '2024-02-01')
  assert.deepEqual([month.totalAdded, month.totalReviewed, month.activeDays], [8, 6, 3])
})

test('calendar offsets include every local date across a change in year or UTC offset', () => {
  for (const [today, start, end] of [
    ['2025-01-01', '2024-12-19', '2024-12-31'],
    ['2025-03-15', '2025-03-02', '2025-03-14'],
    ['2025-11-07', '2025-10-25', '2025-11-06'],
  ]) {
    const { days } = activityHistory({}, today, 14)
    assert.equal(new Set(days.map(d => d.key)).size, 14)
    assert.deepEqual([days[0].key, days.at(-2)?.key, days.at(-1)?.key], [start, end, today])
  }
})

test('calendar defers review marks until history is ready and excludes adjacent months', () => {
  const pending = studyMonth('2024-03-01', activity)
  assert.equal(pending.days[0].added, true)
  assert.ok(pending.days.every(day => !day.reviewed))
  const { days, year, month, firstColumn } = studyMonth('2024-12-20', {}, {
    before: { ...stat, lastSeen: new Date(2024, 11, 1).getTime() - 1 },
    start: { ...stat, lastSeen: new Date(2024, 11, 1).getTime() },
    end: { ...stat, lastSeen: new Date(2025, 0, 1).getTime() - 1 },
    next: { ...stat, lastSeen: new Date(2025, 0, 2).getTime() },
  })
  assert.deepEqual([year, month, firstColumn], [2024, 12, 7])
  assert.deepEqual(days.filter(d => d.reviewed).map(d => d.day), [1, 31])
})
