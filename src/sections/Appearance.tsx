import { useSyncExternalStore } from 'react'
import { Sun } from '@/components/ui/icons'
import { toast } from 'sonner'
import { getAppearance, setAppearance, subscribeAppearance } from '@/platform/preferences'
import { APPEARANCE_CHOICES } from './navigation'

export default function Appearance() {
  const { appearance } = useSyncExternalStore(subscribeAppearance, getAppearance)
  return <section className="settings-card settings-row" aria-labelledby="appearance-title">
    <h3 id="appearance-title" className="settings-title"><Sun />外观</h3>
    <div role="group" aria-label="主题模式" className="settings-control segment">
      {APPEARANCE_CHOICES.map(({ value, label, description, icon: Icon }) => <button key={value} type="button"
        aria-label={label + ' ' + description} aria-pressed={appearance === value}
        onClick={() => { if (!setAppearance(value)) toast.error('外观设置未保存，请检查设备存储') }}>
        <Icon />{label}
      </button>)}
    </div>
  </section>
}
