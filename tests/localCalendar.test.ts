import assert from 'node:assert/strict'
import { test } from 'node:test'
import { dayKey } from '../src/lib/localCalendar'

test('activity keys follow local midnight and keep independent year and month padding', () => {
  assert.equal(dayKey(new Date(2025, 11, 31, 23, 59, 59)), '2025-12-31')
  assert.equal(dayKey(new Date(2026, 0, 1, 0)), '2026-01-01')
})
