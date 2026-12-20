import assert from 'node:assert/strict'
import test from 'node:test'
import { createEntrySession, type EntryPrompt } from '../src/sections/entrySession'

test('one entry batch per workspace, and only the active batch can release it', () => {
  const personal = createEntrySession()
  const practice = createEntrySession()
  const unexpected = () => assert.fail('no review expected')
  const today = personal.begin(unexpected)!
  assert.ok(today)
  assert.equal(personal.begin(unexpected), undefined)
  const independent = practice.begin(unexpected)!
  assert.ok(independent)
  today.close()
  const management = personal.begin(unexpected)!
  assert.ok(management)
  today.close()
  assert.equal(personal.begin(unexpected), undefined)
  assert.equal(independent.signal.aborted, false)
  management.close()
  independent.close()
})

test('an entry answer belongs to its own prompt, even within one batch', async () => {
  const session = createEntrySession()
  const prompts: EntryPrompt[] = []
  const batch = session.begin(prompt => prompts.push(prompt))!
  const task = { kind: 'gloss' as const, words: [{ id: 'a', text: 'apple' }] }
  const first = batch.review(task)
  assert.throws(() => batch.review(task), /already open/)
  const answer = { kind: 'gloss', values: { a: '苹果' } } as const
  assert.equal(prompts[0].answer(answer), true)
  assert.deepEqual(await first, answer)

  const second = batch.review(task)
  assert.notEqual(prompts[0].step, prompts[1].step)
  assert.equal(prompts[0].answer(answer), false)
  assert.equal(prompts[1].answer({ kind: 'gloss', values: {} }), true)
  assert.deepEqual(await second, { kind: 'gloss', values: {} })
  batch.close()
})

test('ending an entry settles a pending review and cannot affect the next submission', async () => {
  const session = createEntrySession()
  const prompts: EntryPrompt[] = []
  const current = session.begin(prompt => prompts.push(prompt))!
  const pending = current.review({ kind: 'gloss', words: [] })
  current.close()
  assert.equal(current.signal.aborted, true)
  assert.equal(await pending, undefined)
  const next = session.begin(prompt => prompts.push(prompt))!
  const retry = next.review({ kind: 'gloss', words: [] })
  assert.equal(prompts[0].answer({ kind: 'gloss', values: {} }), false)
  assert.equal(next.signal.aborted, false)
  next.close()
  assert.equal(await retry, undefined)
})
