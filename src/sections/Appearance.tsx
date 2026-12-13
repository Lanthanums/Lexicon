import { useSyncExternalStore } from 'react'
import { Monitor, Moon, Sun } from '@/components/ui/icons'
import { toast } from 'sonner'
import { getAppearance, setAppearance, subscribeAppearance } from '@/platform/appearance'

const choices = [
  { value: 'system', label: '跟随系统', description: '随设备自动切换', icon: Monitor },
  { value: 'light', label: '浅色', description: '固定浅色外观', icon: Sun },
  { value: 'dark', label: '深色', description: '固定深色外观', icon: Moon },
] as const

export default function Appearance() {
  const { appearance } = useSyncExternalStore(subscribeAppearance, getAppearance)
  return <section className="settings-card settings-row" aria-labelledby="appearance-title">
    <h3 id="appearance-title" className="settings-title"><Sun />外观</h3>
    <div role="group" aria-label="主题模式" className="settings-control segment">
      {choices.map(({ value, label, description, icon: Icon }) => <button key={value} type="button"
        aria-label={label + ' ' + description} aria-pressed={appearance === value}
        onClick={() => { if (!setAppearance(value)) toast.error('外观设置未保存，请检查设备存储') }}>
        <Icon />{label}
      </button>)}
    </div>
  </section>
}
