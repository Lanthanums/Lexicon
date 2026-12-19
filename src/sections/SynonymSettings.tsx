import { SETTINGS } from './navigation'
import { WORDNET_LABEL } from '@/lib/wordnet'
import { DEFAULT_SYNONYM_MODE, SYNONYM_KEY_LIMIT } from '@/lib/libraryDefaults'
import { useState } from 'react'
import { Layers3 } from '@/components/ui/icons'
import { toast } from 'sonner'
import { useLibrary } from '@/store/libraryContext'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'

export default function SynonymSettings() {
  const { state, librarySignal, updateSynonymSettings } = useLibrary()
  const mode = state.settings.synonymMode ?? DEFAULT_SYNONYM_MODE
  const [draft, setDraft] = useState<{ owner: AbortSignal; key: string }>()
  if (draft && draft.owner !== librarySignal) setDraft(undefined)
  const key = draft?.key ?? state.settings.synonymApiKey ?? ''

  function saveKey() {
    updateSynonymSettings({ synonymApiKey: key.trim() })
    setDraft(undefined)
    toast.success('近义词 API 设置已保存')
  }
  return <section className="settings-card" aria-labelledby={SETTINGS.synonym.id}>
    <div className="settings-row">
      <div><h3 id={SETTINGS.synonym.id} className="settings-title"><Layers3 size={18} />{SETTINGS.synonym.label}</h3></div>
      <div className="settings-control settings-control-select">
        {/* Two choices read better as a segmented control than as a native dropdown. */}
        <div role="radiogroup" aria-label="近义词模式" className="inline-flex shrink-0 rounded-lg border bg-background p-1">
          {([['offline', '离线候选'], ['verified', '联网校验']] as const).map(([value, label]) => <button key={value} type="button" role="radio" aria-checked={mode === value}
            className={`rounded-md px-3 py-2 text-sm transition-colors ${mode === value ? 'bg-primary/10 font-medium text-primary' : 'text-muted-foreground hover:text-foreground'}`}
            onClick={() => { if (mode !== value) updateSynonymSettings({ synonymMode: value }) }}
            onKeyDown={event => {
              if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return
              event.preventDefault()
              const next = value === 'offline' ? 'verified' : 'offline'
              updateSynonymSettings({ synonymMode: next })
              ;(event.currentTarget.parentElement?.querySelector(`[data-mode="${next}"]`) as HTMLButtonElement | null)?.focus()
            }}
            data-mode={value} tabIndex={mode === value ? 0 : -1}>{label}</button>)}
        </div>
      </div>
    </div>
    <div className="settings-detail">
      {mode === 'verified' && <div className="mt-4">
        <Label htmlFor="synonym-api-key">Datamuse API key（可选）</Label>
        <div className="mt-2 flex flex-wrap gap-2">
          <Input id="synonym-api-key" type="password" maxLength={SYNONYM_KEY_LIMIT} autoComplete="off"
            className="min-w-0 flex-1 basis-48" value={key}
            onChange={event => setDraft({ owner: librarySignal, key: event.target.value })} />
          <Button variant="outline" onClick={saveKey}>保存密钥</Button>
        </div>
        <p className="mt-2 text-xs leading-5 text-muted-foreground">候选词会发送至 Datamuse，备份含密钥。</p>
      </div>}
      <p className="mt-3 text-xs leading-5 text-muted-foreground"><a className="text-muted-foreground hover:text-foreground underline underline-offset-2" href="/wordnet/LICENSE-OEWN.txt" download="Open-English-WordNet-LICENSE.txt">{WORDNET_LABEL} · CC BY 4.0</a></p>
    </div>
  </section>
}
