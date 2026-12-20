import test from 'node:test'
import assert from 'node:assert/strict'
import {
  CREDENTIAL_DICTIONARIES,
  WIKTIONARY,
  YOUDAO_WEB,
  changeProviders,
  defaultDictionaryProviders,
  dictionarySettings,
} from '../src/lib/dictionaryProviders'

const credentials = {
  type: 'credentials',
  preset: CREDENTIAL_DICTIONARIES.baidu,
  appId: ' app ',
  apiKey: ' example ',
} as const

test('new providers precede the fallback or append when it is absent, preserving all existing rows', () => {
  const original = defaultDictionaryProviders()
  const [first, fallback] = original
  const fields = {
    label: ' Example ',
    endpoint: ' https://example.invalid/{word} ',
    appId: ' ',
    apiKey: ' ',
    glossPath: ' item ',
  }
  const configured = changeProviders(original, credentials)
  assert.ok(configured)
  const withCustom = changeProviders(configured, { type: 'custom', fields })
  assert.ok(withCustom)
  const custom = {
    id: withCustom[2].id,
    label: 'Example',
    enabled: true,
    endpoint: 'https://example.invalid/{word}',
    appId: undefined,
    apiKey: undefined,
    glossPath: 'item',
  }
  assert.match(custom.id, /^custom-[a-z0-9]+$/)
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
  const original = [first, old, last]
  const { key } = dictionarySettings(original).rows[1]
  const next = changeProviders(original, { ...credentials, key })
  const edited = { ...old, appId: 'app', apiKey: 'example', enabled: true }
  assert.deepEqual(next, [first, edited, last])
  const primary = changeProviders(next, { type: 'prefer', key })
  assert.deepEqual(primary, [edited, first, last])
  assert.equal(changeProviders(primary, { type: 'prefer', key }), undefined)
  const withoutPreset = [first]
  assert.equal(changeProviders(withoutPreset, { type: 'prefer', key }), undefined)
  const disabled = changeProviders(primary, { type: 'toggle', key, enabled: false })
  assert.deepEqual(disabled, [{ ...edited, enabled: false }, first, last])
  assert.deepEqual(changeProviders(disabled, { type: 'remove', key }), [first, last])
  assert.equal(old.enabled, false)
})

test('invalid forms do not publish changes and a repeated timestamp cannot overwrite a custom dictionary', (t) => {
  const providers = defaultDictionaryProviders()
  const fields = { label: '', endpoint: 'no placeholder', appId: '', apiKey: '', glossPath: '' }
  assert.equal(changeProviders(providers, { type: 'custom', fields }), undefined)
  assert.equal(changeProviders(providers, { ...credentials, appId: ' ' }), undefined)
  assert.equal(changeProviders(providers, { ...credentials, apiKey: '' }), undefined)
  t.mock.method(Date, 'now', () => 35)
  fields.endpoint = 'https://example.invalid/{word}'
  const add = { type: 'custom', fields } as const
  const first = changeProviders(providers, add)
  assert.ok(first)
  const second = changeProviders(first, add)
  assert.ok(second)
  const third = changeProviders(second, add)
  assert.ok(third)
  assert.equal(first[1].label, '自定义 API')
  assert.deepEqual(
    third.slice(1, 4).map((p) => p.id),
    ['custom-z', 'custom-10', 'custom-11'],
  )
  const key = dictionarySettings(third).rows[2].key
  assert.deepEqual(changeProviders(third, { type: 'remove', key }), [first[0], first[1], third[3], first[2]])
})

test('a backup can keep multiple rows per service without editing or promoting the wrong row', () => {
  const first = { id: 'baidu', label: '旧', enabled: true, appId: 'old', apiKey: 'a' }
  const second = { ...first, label: '新', appId: 'new', apiKey: 'b' }
  const original = [first, second]
  const { rows, missingPresets } = dictionarySettings(original)
  assert.notEqual(rows[0].key, rows[1].key)
  assert.deepEqual(
    rows.map((row) => row.isPrimary),
    [true, false],
  )
  assert.equal(
    missingPresets.some((p) => p.id === 'baidu'),
    false,
  )
  const { key } = rows[1]
  assert.deepEqual(changeProviders(original, { type: 'prefer', key }), [second, first])
  assert.deepEqual(changeProviders(original, { type: 'toggle', key, enabled: false }), [
    first,
    { ...second, enabled: false },
  ])
  assert.deepEqual(changeProviders(original, { type: 'remove', key }), [first])
  assert.deepEqual(changeProviders(original, { ...credentials, key }), [
    first,
    { ...second, appId: 'app', apiKey: 'example' },
  ])
  assert.equal(changeProviders(original, credentials), undefined)
  assert.equal(
    changeProviders(original, { ...credentials, key, preset: CREDENTIAL_DICTIONARIES.youdaoCloud }),
    undefined,
  )
  const remaining = [first]
  assert.equal(changeProviders(remaining, { type: 'remove', key }), undefined)
  assert.equal(changeProviders(remaining, { ...credentials, key }), undefined)
})

test('confirming the same enabled state or credentials reuses the provider list', () => {
  const row = { id: 'baidu', label: '导入名称', enabled: true, appId: 'app', apiKey: 'example' }
  const providers = [row, { ...row }]
  const { key } = dictionarySettings(providers).rows[1]
  assert.equal(changeProviders(providers, { ...credentials, key }), providers)
  assert.equal(changeProviders(providers, { type: 'toggle', key, enabled: true }), providers)
  assert.equal(changeProviders(providers, { type: 'prefer', key }), providers)
  const disabled = [row, { ...row, enabled: false }]
  assert.deepEqual(changeProviders(disabled, { ...credentials, key }), providers)
})

test('settings may edit private provider rows but cannot rewrite the shared presets or routes', () => {
  const defaults = defaultDictionaryProviders()
  const { missingPresets } = dictionarySettings(defaults)
  for (const route of [WIKTIONARY, YOUDAO_WEB]) {
    assert.ok(Object.isFrozen(route))
    assert.ok(Object.isFrozen(route.configured))
  }
  assert.ok(Object.isFrozen(CREDENTIAL_DICTIONARIES))
  assert.equal(missingPresets.length, 2)
  for (const preset of missingPresets) assert.ok(Object.isFrozen(preset))
  defaults[0].enabled = false
  assert.equal(defaultDictionaryProviders()[0].enabled, true)
})
