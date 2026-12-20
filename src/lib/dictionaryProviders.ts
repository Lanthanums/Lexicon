import { isRecord, type DictProviderConfig } from '../types'

type CustomFields = Required<Omit<DictProviderConfig, 'id' | 'enabled'>>
const optionalText = { endpoint: '', appId: '', apiKey: '', glossPath: '' } satisfies Omit<CustomFields, 'label'>
const optionKeys = Object.keys(optionalText)
export const EMPTY_CUSTOM_FIELDS = Object.freeze<CustomFields>({ label: '', ...optionalText })

/** Import validates stored types. Service IDs, extra metadata and old templates must survive unchanged. */
export function isStoredProvider(row: unknown): row is DictProviderConfig {
  return isRecord(row) && typeof row.id === 'string' && typeof row.label === 'string' &&
    typeof row.enabled === 'boolean' && optionKeys.every(key => row[key] === undefined || typeof row[key] === 'string')
}

export const YOUDAO_WEB = Object.freeze({
  configured: Object.freeze({ id: 'youdao-web', label: '网易有道（免费 · 快速）', enabled: true }),
  name: '网易有道',
  hint: '有道网页词典 · 无需配置密钥',
} as const)

export const WIKTIONARY = Object.freeze({
  configured: Object.freeze({ id: 'wiktionary', label: '维基词典 + MyMemory（免费 · 较慢 · 默认关闭）', enabled: false }),
  name: '维基词典 + MyMemory',
  hint: '英文释义与翻译 · 无需配置密钥',
} as const)

const builtIns = [YOUDAO_WEB, WIKTIONARY]

export function defaultDictionaryProviders(): DictProviderConfig[] {
  return builtIns.map((provider) => ({ ...provider.configured }))
}

export const CREDENTIAL_DICTIONARIES = Object.freeze({
  baidu: Object.freeze({
    id: 'baidu',
    label: '百度翻译',
    hint: 'fanyi-api.baidu.com · 需自行申请凭据及确认额度',
    appIdLabel: 'APP ID',
    apiKeyLabel: '密钥',
  }),
  youdaoCloud: Object.freeze({
    id: 'youdao-cloud',
    label: '有道智云',
    hint: 'openapi.youdao.com · 需自行申请凭据及确认额度',
    appIdLabel: '应用 ID（appKey）',
    apiKeyLabel: '应用密钥',
  }),
} as const)

const credentialPresets = Object.values(CREDENTIAL_DICTIONARIES)
const CUSTOM_PREFIX = 'custom-'

// Old backups may contain several configurations for one service, including
// custom IDs created in the same millisecond. Never rewrite their persisted IDs.
function providerRows(providers: readonly DictProviderConfig[]) {
  const seen = new Map<string, number>()
  return providers.map((provider) => {
    const occurrence = seen.get(provider.id) ?? 0
    seen.set(provider.id, occurrence + 1)
    return { provider, key: `${occurrence}:${provider.id}` as const }
  })
}

type RowKey = ReturnType<typeof providerRows>[number]['key']

export function dictionarySettings(providers: readonly DictProviderConfig[]) {
  const primary = providers.findIndex((provider) => provider.enabled)
  const rows = providerRows(providers).map(({ key, provider }, index) => {
    const builtIn = builtIns.find((item) => item.configured.id === provider.id)
    const preset = credentialPresets.find((p) => p.id === provider.id)
    const hint = preset
      ? provider.appId
        ? '已配置密钥'
        : preset.hint
      : (builtIn?.hint ?? provider.endpoint ?? '自定义接口')
    return {
      key,
      provider,
      preset,
      hint,
      name: builtIn?.name ?? provider.label,
      isCustom: provider.id.startsWith(CUSTOM_PREFIX),
      isPrimary: primary === index,
    }
  })
  const missingPresets = credentialPresets.filter((preset) => !providers.some((p) => p.id === preset.id))
  return { rows, missingPresets }
}

export interface DictionaryCredentials {
  preset: (typeof credentialPresets)[number]
  key?: RowKey
  appId: string
  apiKey: string
}

function customId(providers: readonly DictProviderConfig[]) {
  const used = new Set(providers.map((p) => p.id))
  let candidate = Date.now()
  while (used.has(CUSTOM_PREFIX + candidate.toString(36))) candidate++
  return CUSTOM_PREFIX + candidate.toString(36)
}

export type DictionaryChange =
  | ({ type: 'credentials' } & DictionaryCredentials)
  | { type: 'custom'; fields: CustomFields }
  | { type: 'toggle'; key: RowKey; enabled: boolean }
  | { type: 'remove' | 'prefer'; key: RowKey }

function promote(providers: readonly DictProviderConfig[], index: number) {
  if (index <= 0) return
  const provider = providers[index]
  const preceding = providers.slice(0, index)
  // A rotation can be invisible only among identical rows. Compare all
  // imported fields in their stored order, including unknown metadata.
  if (preceding.every(row => row.id === provider.id)) {
    const stored = JSON.stringify(provider)
    if (preceding.every(row => JSON.stringify(row) === stored)) return providers
  }
  return [provider, ...preceding, ...providers.slice(index + 1)]
}

/** Reject invalid changes with undefined. Reuse the list on a valid, unchanged submission. */
export function changeProviders(
  providers: readonly DictProviderConfig[],
  change: DictionaryChange,
): readonly DictProviderConfig[] | undefined {
  // Newly configured services precede the slow fallback.
  function insert(provider: DictProviderConfig) {
    const index = providers.findIndex((p) => p.id === WIKTIONARY.configured.id)
    const next = [...providers]
    next.splice(index < 0 ? next.length : index, 0, provider)
    return next
  }
  const target = 'key' in change ? change.key : undefined
  const index = target === undefined ? -1 : providerRows(providers).findIndex((row) => row.key === target)
  if (target !== undefined && index < 0) return
  const row = providers[index]
  switch (change.type) {
    case 'credentials': {
      const { id, label } = change.preset
      const keys = { enabled: true, appId: change.appId.trim(), apiKey: change.apiKey.trim() }
      if (!keys.appId || !keys.apiKey) return
      if (!row) return providers.some((p) => p.id === id) ? undefined : insert({ id, label, ...keys })
      if (row.id !== id) return
      if (row.enabled && row.appId === keys.appId && row.apiKey === keys.apiKey) return providers
      // Preserve the chosen row's imported label and any extra attributes.
      return providers.map((p, i) => (i === index ? { ...p, ...keys } : p))
    }
    case 'custom': {
      const { label, endpoint, appId, apiKey, glossPath } = change.fields
      if (!endpoint.includes('{word}')) return
      return insert({
        id: customId(providers),
        label: label.trim() || '自定义 API',
        enabled: true,
        endpoint: endpoint.trim(),
        appId: appId.trim() || undefined,
        apiKey: apiKey.trim() || undefined,
        glossPath: glossPath.trim() || undefined,
      })
    }
    case 'toggle':
      if (row.enabled === change.enabled) return providers
      return providers.map((p, i) => (i === index ? { ...p, enabled: change.enabled } : p))
    case 'remove':
      return providers.filter((_, i) => i !== index)
    case 'prefer':
      return promote(providers, index)
  }
}
