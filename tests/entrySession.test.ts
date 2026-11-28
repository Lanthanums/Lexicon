import assert from 'node:assert/strict'
import test from 'node:test'
import { createEntrySession } from '../src/sections/entrySession'

test('entry controls share one claim per library and release only their own claim', () => {
  const personal = createEntrySession()
  const practice = createEntrySession()
  const today = Symbol('today')
  const management = Symbol('management')
  assert.equal(personal.claim(today), true)
  assert.equal(personal.claim(management), false)
  assert.equal(practice.claim(management), true)
  personal.release(management)
  assert.equal(personal.claim(management), false)
  personal.release(today)
  assert.equal(personal.claim(management), true)
})
