import test from 'node:test'
import assert from 'node:assert/strict'
import { CREDENTIAL_DICTIONARIES, changeProviders, defaultDictionaryProviders } from '../src/lib/dictionaryProviders'

const credentials = {
  type: 'credentials', preset: CREDENTIAL_DICTIONARIES.baidu, appId: ' app ', apiKey: ' example ',
} as const

test('new providers precede the fallback or append when it is absent, preserving all existing rows', () => {
  const original = defaultDictionaryProviders()
  const [first, fallback] = original
  const custom = { id: 'custom-1', label: 'Example', enabled: true }
  const configured = changeProviders(original, credentials)
  const withCustom = changeProviders(configured, { type: 'add', provider: custom })
  const expected = { id: 'baidu', label: '百度翻译', appId: 'app', apiKey: 'example', enabled: true }
  assert.deepEqual(withCustom, [first, expected, custom, fallback])
  assert.deepEqual(changeProviders([first], credentials), [first, expected])
  assert.deepEqual(original, defaultDictionaryProviders())
  assert.equal(withCustom[0], first)
  assert.equal(withCustom.at(-1), fallback)
})

test('editing credentials keeps imported metadata and order, promotion moves only one row', () => {
  const [first, last] = defaultDictionaryProviders()
  const old = { id: 'baidu', label: '导入名称', enabled: false, glossPath: 'text', extra: 1 }
  const next = changeProviders([first, old, last], credentials)
  const edited = { ...old, appId: 'app', apiKey: 'example', enabled: true }
  assert.deepEqual(next, [first, edited, last])
  const primary = changeProviders(next, { type: 'prefer', id: 'baidu' })
  assert.deepEqual(primary, [edited, first, last])
  assert.equal(changeProviders(primary, { type: 'prefer', id: 'baidu' }), primary)
  assert.equal(changeProviders(primary, { type: 'prefer', id: 'missing' }), primary)
  const disabled = changeProviders(primary, { type: 'toggle', id: 'baidu', enabled: false })
  assert.deepEqual(disabled, [{ ...edited, enabled: false }, first, last])
  assert.deepEqual(changeProviders(disabled, { type: 'remove', id: 'baidu' }), [first, last])
  assert.equal(old.enabled, false)
})
