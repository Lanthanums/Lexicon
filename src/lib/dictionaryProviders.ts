import type { DictProviderConfig } from '../types'

export const YOUDAO_WEB = {
  configured: { id: 'youdao-web', label: '网易有道（免费 · 快速）', enabled: true },
  name: '网易有道',
  hint: '有道网页词典 · 无需配置密钥',
} as const

export const WIKTIONARY = {
  configured: { id: 'wiktionary', label: '维基词典 + MyMemory（免费 · 较慢 · 默认关闭）', enabled: false },
  name: '维基词典 + MyMemory',
  hint: '英文释义与翻译 · 无需配置密钥',
} as const

const builtIns = [YOUDAO_WEB, WIKTIONARY]

export function builtInDictionary(id: string) {
  return builtIns.find(provider => provider.configured.id === id)
}

export function defaultDictionaryProviders(): DictProviderConfig[] {
  return builtIns.map(provider => ({ ...provider.configured }))
}

export const CREDENTIAL_DICTIONARIES = {
  baidu: {
    id: 'baidu',
    label: '百度翻译',
    hint: 'fanyi-api.baidu.com · 需自行申请凭据及确认额度',
    appIdLabel: 'APP ID',
    apiKeyLabel: '密钥',
  },
  youdaoCloud: {
    id: 'youdao-cloud',
    label: '有道智云',
    hint: 'openapi.youdao.com · 需自行申请凭据及确认额度',
    appIdLabel: '应用 ID（appKey）',
    apiKeyLabel: '应用密钥',
  },
} as const

export const credentialPresets = Object.values(CREDENTIAL_DICTIONARIES)
export type CredentialPreset = (typeof credentialPresets)[number]

export function credentialPreset(id: string) {
  return credentialPresets.find(preset => preset.id === id)
}

const CUSTOM_PREFIX = 'custom-'

export function isCustomDictionary(id: string) {
  return id.startsWith(CUSTOM_PREFIX)
}

function customId(providers: readonly DictProviderConfig[]) {
  const used = new Set(providers.map(p => p.id))
  let candidate = Date.now()
  while (used.has(CUSTOM_PREFIX + candidate.toString(36))) candidate++
  return CUSTOM_PREFIX + candidate.toString(36)
}

type CustomFields = Required<Pick<DictProviderConfig, 'label' | 'endpoint' | 'appId' | 'apiKey' | 'glossPath'>>

export type DictionaryChange =
  | { type: 'credentials'; preset: CredentialPreset; appId: string; apiKey: string }
  | { type: 'custom'; fields: CustomFields }
  | { type: 'toggle'; id: string; enabled: boolean }
  | { type: 'remove'; id: string }
  | { type: 'prefer'; id: string }

/** Provider order is persisted. A newly configured service precedes the slow fallback. */
export function changeProviders(providers: readonly DictProviderConfig[], change: DictionaryChange): readonly DictProviderConfig[] {
  function insert(provider: DictProviderConfig) {
    const index = providers.findIndex(p => p.id === WIKTIONARY.configured.id)
    const next = [...providers]
    next.splice(index < 0 ? next.length : index, 0, provider)
    return next
  }
  switch (change.type) {
    case 'credentials': {
      const { id, label } = change.preset
      const keys = { enabled: true, appId: change.appId.trim(), apiKey: change.apiKey.trim() }
      if (!keys.appId || !keys.apiKey) return providers
      // Preserve imported labels and any additional provider attributes.
      return providers.some(p => p.id === id)
        ? providers.map(p => p.id === id ? { ...p, ...keys } : p)
        : insert({ id, label, ...keys })
    }
    case 'custom': {
      const { label, endpoint, appId, apiKey, glossPath } = change.fields
      if (!endpoint.includes('{word}')) return providers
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
      return providers.map(p => p.id === change.id ? { ...p, enabled: change.enabled } : p)
    case 'remove':
      return providers.filter(p => p.id !== change.id)
    case 'prefer': {
      const index = providers.findIndex(p => p.id === change.id)
      if (index <= 0) return providers
      return [providers[index], ...providers.slice(0, index), ...providers.slice(index + 1)]
    }
  }
}
