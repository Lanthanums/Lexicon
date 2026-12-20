import assert from 'node:assert/strict'
import test from 'node:test'
import { searchExcerpt, searchMatches } from '../src/sections/searchText'

function marked(text: string, needle: string) {
  return Array.from(searchMatches(text, needle), ({ start, end }) => text.slice(start, end))
}

test('library search marks original text after case conversions and keeps repeated matches separate', () => {
  assert.deepEqual(marked('İstanbul', 'stan'), ['stan'])
  assert.deepEqual(marked('İ词义 目标 目标', '目标'), ['目标', '目标'])
  assert.deepEqual(marked('İİ', 'i'), ['İ', 'İ'])
  assert.deepEqual(marked('banana', 'ana'), ['ana'])
  assert.deepEqual(marked('İstanbul', ''), [])
  assert.deepEqual(marked('İstanbul', 'xyz'), [])
})

test('search excerpts preserve the legacy window without breaking a character at either edge', () => {
  const short = '字'.repeat(144)
  for (const character of ['𠮷', 'e\u0301', '👋🏽']) {
    assert.equal(searchExcerpt(short + character + '结束', 'x'), short + character + '…')
    const head = '前'.repeat(90)
    const tail = '后'.repeat(34)
    const match = '目标' + '中'.repeat(107)
    assert.equal(searchExcerpt(head + character + tail + match + character + '末', '目标'),
      '…' + character + tail + match + character)
  }
  const prefix = 'İ'.repeat(120)
  assert.equal(searchExcerpt(prefix + 'needle', 'needle'), '…' + 'İ'.repeat(35) + 'needle')
})
