import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createReviewPlan, MASTERY_RANGES, REVIEW_RANGE, type MasteryBand } from '../src/lib/reviewForecast'
import { DAY, MAX_MASTERY_LEVEL } from '../src/lib/memorySchedule'
import { localDayStart } from '../src/lib/localCalendar'

test('forecast moves only scheduled words and keeps every day conserved', () => {
  const now = new Date(2025, 0, 1, 12, 0, 0, 0).getTime()
  const words = { a: {}, b: {}, c: {}, d: {}, e: {}, f: {} }
  const stats = {
    a: { correct: 0, wrong: 0, level: 0, dueAt: now - 1000 },
    b: { correct: 0, wrong: 0, level: 0, lastSeen: now - 2 * DAY },
    c: { correct: 4, wrong: 0, level: 4, dueAt: now },
    d: { correct: 9, wrong: 0, level: 5, dueAt: now + 100 * DAY },
    e: { correct: 2, wrong: 0, level: 2, dueAt: now + 2 * DAY },
  }
  const forecast = createReviewPlan(words, stats).forecast({ now })
  assert.equal(forecast.days.length, 7)
  assert.equal(forecast.totalWords, 6)
  assert.equal(forecast.scheduledWords, 5)
  assert.equal(forecast.unscheduledWords, 1)
  assert.equal(forecast.hasPlan, true)
  assert.equal(forecast.dueWithinHorizon, 4)
  assert.equal(forecast.days[0].label, '今天')
  assert.equal(forecast.days[1].label, '明天')

  for (const day of forecast.days) {
    assert.equal(day.total, 6)
    assert.equal(day.familiar + day.needsReview + day.unfamiliar, day.total)
  }

  // day 0 reviews the overdue a/b and level-4 c
  assert.equal(forecast.days[0].familiar, 2)
  assert.equal(forecast.days[0].needsReview, 3)
  assert.equal(forecast.days[0].unfamiliar, 1)
  assert.equal(forecast.days[0].reviewed, 3)
  // the word with no plan never drifts into mastery
  assert.ok(forecast.days.every((day) => day.unfamiliar >= 1))
})

test('current distribution uses the four requested level bands', () => {
  const { distribution } = createReviewPlan(
    { a: {}, b: {}, c: {}, d: {}, e: {}, f: {} },
    {
      a: { correct: 0, wrong: 0, level: 0 },
      b: { correct: 0, wrong: 0, level: 2 },
      c: { correct: 0, wrong: 0, level: 4 },
      d: { correct: 0, wrong: 0, level: 5 },
      e: { correct: 0, wrong: 0, level: 1 },
    },
  )
  assert.deepEqual(distribution, {
    unfamiliar: 2,
    vague: 2,
    mastered: 1,
    familiar: 1,
    total: 6,
  })
})

test('no plan and empty libraries have honest empty states, not invented curves', () => {
  const now = new Date(2025, 0, 1, 12).getTime()
  const noPlan = createReviewPlan(
    { x: {}, y: {} },
    { x: { correct: 1, wrong: 0, level: 1 }, y: { correct: 0, wrong: 0, level: 0 } },
  ).forecast({ now })
  assert.equal(noPlan.hasWords, true)
  assert.equal(noPlan.hasPlan, false)
  assert.equal(noPlan.dueWithinHorizon, 0)
  assert.equal(noPlan.days[0].familiar, 0)
  assert.equal(noPlan.days[0].unfamiliar, 1)
  assert.ok(noPlan.days.every((day) => day.needsReview === 1 && day.unfamiliar === 1))

  const empty = createReviewPlan({}, {}).forecast({ now })
  assert.equal(empty.hasWords, false)
  assert.equal(empty.hasPlan, false)
  assert.equal(empty.totalWords, 0)
  assert.ok(empty.days.every((day) => day.total === 0))
})

test('one plan can project different clocks without rereading words or changing its input', () => {
  const now = new Date(2026, 4, 12, 12).getTime()
  const tomorrow = localDayStart(now, 1)
  const stat = Object.freeze({ correct: 1, wrong: 0, level: 4, dueAt: tomorrow })
  let reads = 0
  const plan = createReviewPlan(
    { a: {} },
    {
      get a() {
        reads++
        return stat
      },
    },
  )
  assert.equal(reads, 1)
  assert.equal(plan.forecast({ now, days: 1 }).dueWithinHorizon, 0)
  const complete = plan.forecast({ now, days: 2 })
  assert.deepEqual(
    complete.days.map((day) => day.reviewed),
    [0, 1],
  )
  assert.equal(plan.forecast({ now: tomorrow, days: 0 }).days[0].familiar, 1)
  assert.equal(plan.forecast({ now, days: 100 }).days.length, 14)
  assert.deepEqual(plan.forecast({ now, days: 2 }), complete)
  assert.equal(plan.distribution.mastered, 1)
  assert.ok(Object.isFrozen(plan.distribution))
  assert.equal(stat.level, 4)
  assert.equal(reads, 1)
})

test('legacy fractional ratings are rounded only for the initial distribution', () => {
  const now = new Date(2025, 0, 1, 12).getTime()
  const stat = { correct: 2, wrong: 0, level: 3.5, dueAt: now }
  const plan = createReviewPlan({ a: {} }, { a: stat })
  assert.equal(plan.distribution.mastered, 1)
  // The historical chart treats 4.5 as outside both [1,4] and [5,+infinity).
  const [first] = plan.forecast({ now }).days
  assert.equal(first.familiar, 0)
  assert.equal(first.needsReview, 0)
  assert.equal(first.unfamiliar, 1)
})

test('each supported level belongs to exactly one displayed band and forecast category', () => {
  for (let level = 0; level <= MAX_MASTERY_LEVEL; level++) {
    const matching = Object.entries(MASTERY_RANGES).filter(([, [min, max]]) => min <= level && level <= max)
    assert.equal(matching.length, 1)
    const plan = createReviewPlan({ a: {} }, { a: { correct: 0, wrong: 0, level } })
    assert.equal(plan.distribution[matching[0][0] as MasteryBand], 1)
    assert.equal(
      plan.forecast({ now: 0 }).days[0].needsReview,
      Number(level >= REVIEW_RANGE[0] && level <= REVIEW_RANGE[1]),
    )
  }
})
