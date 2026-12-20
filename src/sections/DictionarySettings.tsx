import { SETTINGS } from './navigation'
import { memo, useId, useState } from 'react'
import { toast } from 'sonner'
import { BookOpen } from '@/components/ui/icons'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { dictionarySettings, type DictionaryChange, type DictionaryCredentials } from '@/lib/dictionaryProviders'
import { useLibrary } from '@/store/libraryContext'

type ProviderRow = ReturnType<typeof dictionarySettings>['rows'][number]

type ApplyChange = (change: DictionaryChange, invalidMessage?: string) => boolean

const blankCustom = { label: '', endpoint: '', appId: '', apiKey: '', glossPath: '' }

export default memo(function DictionarySettings() {
  const { state, changeDictionary, dictionarySignal } = useLibrary()
  const { rows, missingPresets } = dictionarySettings(state.settings.dictProviders)
  const [target, setTarget] = useState<DictionaryCredentials | null>(null)

  const apply: ApplyChange = (change, invalidMessage) => {
    const accepted = changeDictionary(change, dictionarySignal)
    if (!accepted && invalidMessage && !dictionarySignal.aborted) toast.error(invalidMessage)
    return accepted
  }

  function openKeyDialog(preset: DictionaryCredentials['preset'], row?: ProviderRow) {
    setTarget({
      preset, key: row?.key,
      appId: row?.provider.appId ?? '',
      apiKey: row?.provider.apiKey ?? '',
    })
  }

  function toggleProvider(row: ProviderRow, on: boolean) {
    if (on && row.preset && (!row.provider.appId || !row.provider.apiKey)) {
      openKeyDialog(row.preset, row)
      return
    }
    apply({ type: 'toggle', key: row.key, enabled: on })
  }

  return (
    <div
      data-guide="dictionary" className="settings-card"
      style={{ transitionDelay: '120ms' }}
    >
      <h3 id={SETTINGS.dictionary.id} className="settings-title"><BookOpen />{SETTINGS.dictionary.label}</h3>

      <ul className="mt-4 space-y-2">
        {rows.map((row) => {
          const { key, provider: p, name, hint, preset, isCustom, isPrimary } = row
          return (
            <li
              key={key}
              className="provider-row flex items-center gap-4 py-2"
            >
              <button
                type="button"
                data-hint={
                  isPrimary
                    ? '当前首选（默认通道）'
                    : p.enabled
                      ? '设为首选'
                      : '启用后才能设为首选'
                }
                aria-label={`将 ${name} 设为首选`}
                disabled={isPrimary || !p.enabled}
                onClick={() => {
                  if (!apply({ type: 'prefer', key })) return
                  toast.success(`「${name}」已设为首选`, {
                    description: '其余已启用的通道按顺序作为备选',
                  })
                }}
                className={`flex size-4 shrink-0 items-center justify-center rounded-full border transition-all duration-150 ${
                  isPrimary
                    ? 'border-primary'
                    : p.enabled
                      ? 'pressable border-muted-foreground hover:border-foreground'
                      : 'cursor-not-allowed border-muted-foreground'
                }`}
              >
                {isPrimary && (
                  <span className="size-2 rounded-full bg-primary" />
                )}
              </button>
              <span className="min-w-0 flex-1 break-words text-sm" data-hint={hint}>{name}</span>
              {preset && (
                <button
                  className="shrink-0 text-xs text-primary underline-offset-2 hover:underline"
                  onClick={() => openKeyDialog(preset, row)}
                >
                  {p.appId ? '修改密钥' : '配置密钥'}
                </button>
              )}
              {isCustom && (
                <button
                  className="shrink-0 text-xs text-destructive underline-offset-2 hover:underline"
                  onClick={() => {
                    if (!apply({ type: 'remove', key })) return
                    toast.info(`已移除「${name}」`)
                  }}
                >
                  移除
                </button>
              )}
              <Switch
                checked={p.enabled}
                onCheckedChange={(on) => toggleProvider(row, on)}
                aria-label={`启用 ${name}`}
              />
            </li>
          )
        })}
      </ul>

      <div className="mt-3 flex flex-wrap gap-2">
        {missingPresets.map((preset) => (
          <Button
            key={preset.id}
            variant="outline"
            size="sm"
            className="pressable"
            onClick={() => openKeyDialog(preset)}
          >
            + {preset.label}
          </Button>
        ))}
        <CustomProvider apply={apply} />
      </div>

      <Dialog open={target !== null} onOpenChange={open => !open && setTarget(null)}>
        <DialogContent className="provider-dialog">
          <CredentialForm
            key={target?.key ?? target?.preset.id}
            target={target}
            apply={apply}
            close={() => setTarget(null)}
          />
        </DialogContent>
      </Dialog>
    </div>
  )
})

function ProviderField({ label, value, onChange, placeholder, secret }: {
  label: string
  value: string
  onChange: (value: string) => void
  placeholder?: string
  secret?: boolean
}) {
  const id = useId()
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>{label}</Label>
      <Input id={id} type={secret ? 'password' : 'text'} value={value}
        onChange={event => onChange(event.target.value)} placeholder={placeholder} />
    </div>
  )
}

// The row key scopes an edit. Closing the dialog discards unsubmitted credentials.
function CredentialForm({ target, apply, close }: {
  target: DictionaryCredentials | null
  apply: ApplyChange
  close: () => void
}) {
  const [appId, setAppId] = useState(target?.appId ?? '')
  const [apiKey, setApiKey] = useState(target?.apiKey ?? '')
  const preset = target?.preset

  function saveKeys() {
    if (!target) return
    if (!apply({ type: 'credentials', ...target, appId, apiKey }, '请填写完整的 ID 与密钥')) return
    toast.success(`「${target.preset.label}」已启用`)
    close()
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>配置「{preset?.label}」</DialogTitle>
        <DialogDescription className="sr-only">保存后启用此词典。</DialogDescription>
      </DialogHeader>
      <div className="provider-fields">
        <ProviderField label={preset?.appIdLabel ?? ''} value={appId} onChange={setAppId}
          placeholder="例如 20240101000xxxxxx" />
        <ProviderField label={preset?.apiKeyLabel ?? ''} secret value={apiKey} onChange={setApiKey}
          placeholder="应用密钥" />
      </div>
      <DialogFooter>
        <Button variant="ghost" className="pressable" onClick={close}>取消</Button>
        <Button className="pressable" onClick={saveKeys}>保存并启用</Button>
      </DialogFooter>
    </>
  )
}

// A custom template survives cancellation within this library, until added or the settings unmount.
function CustomProvider({ apply }: { apply: ApplyChange }) {
  const [open, setOpen] = useState(false)
  const [custom, setCustom] = useState(blankCustom)
  const change = (field: keyof typeof blankCustom) => (value: string) =>
    setCustom(current => ({ ...current, [field]: value }))

  function saveCustom() {
    if (!apply({ type: 'custom', fields: custom }, '接口地址必须包含 {word} 占位符')) return
    toast.success('自定义 API 已添加')
    setOpen(false)
    setCustom(blankCustom)
  }

  return (
    <>
      <Button variant="outline" size="sm" className="pressable" onClick={() => setOpen(true)}>
        + 自定义 API
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="provider-dialog">
          <DialogHeader>
            <DialogTitle>添加自定义查词 API</DialogTitle>
            <DialogDescription>
              HTTPS 地址可用 {'{word}'}、{'{appid}'} 和 {'{key}'}。
            </DialogDescription>
          </DialogHeader>
          <div className="provider-fields">
            <ProviderField label="名称" value={custom.label} onChange={change('label')}
              placeholder="例如 我的词典 API" />
            <ProviderField label="接口地址模板" value={custom.endpoint} onChange={change('endpoint')}
              placeholder="https://api.example.com/dict?w={word}" />
            <div className="grid grid-cols-2 gap-3">
              <ProviderField label="App ID（可选）" value={custom.appId} onChange={change('appId')} />
              <ProviderField label="密钥（可选）" secret value={custom.apiKey} onChange={change('apiKey')} />
            </div>
            <ProviderField label="释义字段路径（可选）" value={custom.glossPath} onChange={change('glossPath')}
              placeholder="例如 data.translation" />
          </div>
          <DialogFooter>
            <Button variant="ghost" className="pressable" onClick={() => setOpen(false)}>取消</Button>
            <Button className="pressable" onClick={saveCustom}>添加</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
