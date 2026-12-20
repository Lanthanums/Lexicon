import { CalendarDays, LibraryBig, Monitor, Moon, Settings2, SquareCheckBig, Sun } from '@/components/ui/icons'
import { APPEARANCES } from '@/platform/preferences'

/** The guide and primary navigation present the same pages. Compact captions keep their full accessible names. */
export const TABS = [
  { id: 'today', icon: CalendarDays, caption: '今日学习', description: '查看学习记录，开始复习' },
  { id: 'manage', icon: LibraryBig, caption: '词库', label: '录入与管理词汇', description: '录入单词，管理词组' },
  { id: 'quiz', icon: SquareCheckBig, caption: '综合抽查', description: '选择考查方式、范围和题量' },
  { id: 'settings', icon: Settings2, caption: '设置', label: '设置与备份', description: '配置词典，备份与恢复数据' },
] as const
export type TabId = (typeof TABS)[number]['id']

/** A queued jump must not resolve a reused word ID after a library replacement. */
export interface WordJump {
  id: string
  owner: AbortSignal
}

export const SETTINGS = {
  shape: { id: 'shape-settings-title', label: '形近词分组' },
  synonym: { id: 'synonym-settings-title', label: '近义词候选' },
  dictionary: { id: 'dictionary-title', label: '在线词典' },
  backup: { id: 'backup-title', label: '数据与备份' },
} as const
export type SettingsSection = (typeof SETTINGS)[keyof typeof SETTINGS]

const appearanceLabels = {
  system: { label: '跟随系统', description: '随设备自动切换', icon: Monitor },
  light: { label: '浅色', description: '固定浅色外观', icon: Sun },
  dark: { label: '深色', description: '固定深色外观', icon: Moon },
}
export const APPEARANCE_CHOICES = Object.freeze(
  APPEARANCES.map(value => Object.freeze({ value, ...appearanceLabels[value] })),
)
