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
