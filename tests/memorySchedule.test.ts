import { emptyLibrary } from '../src/lib/libraryDefaults'
import { dayKey } from '../src/lib/localCalendar'
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {recordReviews,MAX_MASTERY_LEVEL,DAY,recallProbability,stabilityOf,scheduleAnswer,rateMastery,pickScheduled,reviewDueAt,reviewTier} from '../src/lib/memorySchedule'
import { createReviewPlan } from '../src/lib/reviewForecast'

const now=Date.UTC(2026,9,29,12)
test('forgetting estimate decays with time and reaches 90% at stability',()=>{
  const s=scheduleAnswer(undefined,true,now)
  assert.equal(s.dueAt,now+DAY)
  assert.equal(recallProbability(s,now),1)
  assert.ok(Math.abs(recallProbability(s,now+DAY)-.9)<1e-10)
  assert.ok(recallProbability(s,now+3*DAY)<recallProbability(s,now+DAY))
})
test('spaced successful recall lengthens stability; immediate drills do not inflate it',()=>{
  const first=scheduleAnswer(undefined,true,now)
  const immediate=scheduleAnswer(first,true,now+60_000)
  assert.equal(stabilityOf(immediate),stabilityOf(first))
  const later=scheduleAnswer(first,true,now+DAY)
  assert.ok(stabilityOf(later)>stabilityOf(first))
  assert.ok(later.dueAt!>now+2*DAY)
})
test('lapse schedules five-minute relearning without losing counters or exceeding bounds',()=>{
  const first=scheduleAnswer(undefined,true,now),spaced=scheduleAnswer(first,true,now+DAY)
  const failed=scheduleAnswer(spaced,false,now+4*DAY)
  assert.equal(failed.dueAt,now+4*DAY+300_000)
  assert.equal(failed.correct,2);assert.equal(failed.wrong,1);assert.equal(failed.memory?.lapses,1)
  assert.ok(stabilityOf(failed)<stabilityOf(spaced))
  let s=failed;for(let i=0;i<200;i++)s=scheduleAnswer(s,i%2===0,now+(i+5)*DAY)
  assert.ok(stabilityOf(s)>=.25&&stabilityOf(s)<=365)
  assert.ok(s.memory!.difficulty>=1&&s.memory!.difficulty<=10)
})
test('legacy intervals can be shorter than a new answer plan', () => {
  const old = { correct: 2, wrong: 1, level: 1, lastSeen: now, dueAt: now + 1 }
  assert.equal(stabilityOf(old), 0.1)
  assert.equal(stabilityOf({ ...old, dueAt: now + 400 * DAY }), 365)
  const small = { ...old, memory: { stability: 0.1, difficulty: 1, lapses: 0 } }
  const large = { ...old, memory: { stability: 365, difficulty: 10, lapses: 0 } }
  assert.equal(stabilityOf(small), 0.1)
  assert.deepEqual(scheduleAnswer(small, true, now).memory, { stability: 0.25, difficulty: 1, lapses: 0 })
  assert.equal(scheduleAnswer(small, false, now).memory?.stability, 0.25)
  assert.equal(scheduleAnswer(large, true, now + 400 * DAY).memory?.stability, 365)
  assert.equal(scheduleAnswer(large, false, now).memory?.difficulty, 10)
  assert.equal(rateMastery(old, 2, now).memory?.difficulty, 5)
  assert.equal(scheduleAnswer(old, true, now).memory?.difficulty, 4.8)
})

test('due, new and advance practice have strict priority, including synonym member groups',()=>{
  const base={correct:1,wrong:0,level:1,lastSeen:now-DAY}
  const entries=[{id:'future',stats:[{...base,dueAt:now+DAY}]},{id:'new',stats:[undefined]},{id:'due',stats:[{...base,dueAt:now-1}]},{id:'group',stats:[{...base,dueAt:now+DAY},{...base,dueAt:now-10}]}]
  const selected=pickScheduled(entries,e=>e.stats,4,now,()=>.999)
  assert.deepEqual(new Set(selected.slice(0,2).map(e=>e.id)),new Set(['due','group']))
  assert.equal(selected[2].id,'new');assert.equal(selected[3].id,'future')
  assert.equal(new Set(selected).size,4)
})
test('legacy due dates are honored and manual mastery never creates answers',()=>{
  const old={correct:8,wrong:2,level:3,lastSeen:now-2*DAY,dueAt:now+5*DAY}
  assert.equal(stabilityOf(old),7);assert.equal(reviewDueAt(old),old.dueAt)
  const rated=rateMastery(old,4,now)
  assert.equal(rated.correct,8);assert.equal(rated.wrong,2);assert.ok(rated.memory)
})

test('explicit plans and legacy inferred dates agree with the forecast', () => {
  const explicit = { correct: 0, wrong: 0, level: 0, dueAt: now - 1 }
  const inferred = { correct: 1, wrong: 0, level: 2, lastSeen: now - 7 * DAY }
  const unscheduled = { correct: 0, wrong: 0, level: 0 }
  assert.equal(reviewDueAt(explicit), now - 1)
  assert.equal(reviewDueAt(inferred), now)
  // A plan imported without practice history is forecastable and still new in the quiz.
  assert.equal(reviewTier(explicit, now), 1)
  assert.equal(reviewTier(inferred, now), 0)
  const stats = { explicit, inferred, unscheduled }
  const forecast = createReviewPlan(stats, stats).forecast({ now, days: 1 })
  assert.equal(forecast.scheduledWords, 2)
  assert.equal(forecast.days[0].reviewed, 2)
})

test('sampling reads each candidate once and uses the earliest tier and highest weight within a group', () => {
  const due = { correct: 1, wrong: 0, level: 1, lastSeen: now - DAY, dueAt: now }
  const future = { ...due, dueAt: now + DAY }
  const choices = [[future], [due], [undefined], [undefined, due], []]
  let reads = 0
  const draw = pickScheduled(choices, stats => { reads++; return stats }, 12, now, () => .4)
  assert.equal(reads, choices.length)
  assert.deepEqual(draw, [choices[3], choices[1], choices[2], choices[0], choices[4]])
  assert.deepEqual(pickScheduled(choices, () => { throw Error('empty draw') }, 0), [])
  assert.deepEqual(pickScheduled([1, 2], () => [undefined], 2, now, () => .5), [1, 2])
})

test('equal weights include the upper edge and repeated candidates consume the first occurrence', () => {
  const draw = (at: number) => pickScheduled(['a', 'b', 'c'], () => [undefined], 1, now, () => at)[0]
  assert.equal(draw(0), 'a')
  assert.equal(draw(1 / 3), 'a')
  assert.equal(draw(1 / 3 + Number.EPSILON), 'b')
  assert.equal(draw(2 / 3), 'b')
  assert.equal(draw(1), 'c')
  const rolls = [.7, 0, 0]
  assert.deepEqual(
    pickScheduled(['a', 'b', 'a', 'c'], () => [undefined], 3, now, () => rolls.shift()!),
    ['a', 'b', 'a'],
  )
})

test('one review preserves duplicate answer order, local midnight, missing words and the input snapshot', () => {
  const initial = emptyLibrary()
  initial.words.a = { id: 'a', text: 'able', groupId: 'g', addedAt: 1, gloss: '能够', meanings: [], source: 'manual' }
  const midnight = new Date(2026, 8, 4).getTime()
  const yesterday = dayKey(new Date(midnight - 1))
  const today = dayKey(new Date(midnight))
  initial.activity[yesterday] = { added: 1, reviewed: 5 }
  const original = structuredClone(initial)
  const missing = { wordId: 'missing', correct: true }
  assert.equal(recordReviews(initial, []), initial)
  assert.equal(recordReviews(initial, [missing]), initial)
  let time = midnight - 1
  const next = recordReviews(initial, [
    missing, { wordId: 'a', correct: true }, { wordId: 'a', correct: false },
  ], () => time++)
  assert.deepEqual(next.stats.a, scheduleAnswer(scheduleAnswer(undefined, true, midnight - 1), false, midnight))
  assert.deepEqual(next.activity, { [yesterday]: { added: 1, reviewed: 6 }, [today]: { added: 0, reviewed: 1 } })
  assert.deepEqual(initial, original)
  assert.equal(next.words, initial.words)
  assert.equal(MAX_MASTERY_LEVEL, 5)
})
