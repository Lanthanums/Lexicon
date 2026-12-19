import { SETTINGS } from './navigation'
import { memo, useState } from 'react'
import { toast } from 'sonner'
import { BookOpen } from '@/components/ui/icons'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { builtInDictionary, credentialPreset, credentialPresets, type CredentialPreset } from '@/lib/dictionaryProviders'
import { useLibrary } from '@/store/libraryContext'
import type { DictProviderConfig } from '@/types'

function providerHint(provider: DictProviderConfig): string {
  const builtIn = builtInDictionary(provider.id)
  if (builtIn) return builtIn.hint
  const preset = credentialPreset(provider.id)
  if (preset) return provider.appId ? '已配置密钥' : preset.hint
  return provider.endpoint ?? '自定义接口'
}

const blankCustom = { label: '', endpoint: '', appId: '', apiKey: '', glossPath: '' }

export default memo(function DictionarySettings() {
  const { state, changeDictionary } = useLibrary()
  const providers = state.settings.dictProviders
  const primary = providers.find(item => item.enabled)
  const [keyTarget, setKeyTarget] = useState<CredentialPreset | null>(null)
  const [appId, setAppId] = useState('')
  const [apiKey, setApiKey] = useState('')

  const [customOpen, setCustomOpen] = useState(false)
  const [custom, setCustom] = useState(blankCustom)
  const missingPresets = credentialPresets.filter(
    (preset) => !providers.some((p) => p.id === preset.id),
  )

  function openKeyDialog(presetId: string) {
    const preset = credentialPreset(presetId)
    const existing = providers.find((p) => p.id === presetId)
    if (!preset) return
    setKeyTarget(preset)
    setAppId(existing?.appId ?? '')
    setApiKey(existing?.apiKey ?? '')
  }

  function saveKeys() {
    if (!keyTarget) return
    if (!appId.trim() || !apiKey.trim()) {
      toast.error('请填写完整的 ID 与密钥')
      return
    }
    changeDictionary({ type: 'credentials', preset: keyTarget, appId, apiKey })
    toast.success(`「${keyTarget.label}」已启用`)
    setKeyTarget(null)
  }

  function toggleProvider(p: DictProviderConfig, on: boolean) {
    // enabling a key-based provider without keys → ask for them first
    const needsKeys = credentialPreset(p.id)
    if (on && needsKeys && (!p.appId || !p.apiKey)) {
      openKeyDialog(p.id)
      return
    }
    changeDictionary({ type: 'toggle', id: p.id, enabled: on })
  }

  function saveCustom() {
    const { label, endpoint, appId, apiKey, glossPath } = custom
    if (!endpoint.includes('{word}')) {
      toast.error('接口地址必须包含 {word} 占位符')
      return
    }
    changeDictionary({
      type: 'add',
      provider: {
        id: 'custom-' + Date.now().toString(36),
        label: label.trim() || '自定义 API',
        enabled: true,
        endpoint: endpoint.trim(),
        appId: appId.trim() || undefined,
        apiKey: apiKey.trim() || undefined,
        glossPath: glossPath.trim() || undefined,
      },
    })
    toast.success('自定义 API 已添加')
    setCustomOpen(false)
    setCustom(blankCustom)
  }

  return (
    <div
      data-guide="dictionary" className="settings-card"
      style={{ transitionDelay: '120ms' }}
    >
      <h3 id={SETTINGS.dictionary.id} className="settings-title"><BookOpen size={18} />{SETTINGS.dictionary.label}</h3>

      <ul className="mt-4 space-y-2">
        {providers.map((p) => {
          const name = builtInDictionary(p.id)?.name ?? p.label
          const keyBased = credentialPreset(p.id)
          const isCustom = p.id.startsWith('custom-')
          const isPrimary = p.enabled && primary?.id === p.id
          return (
            <li
              key={p.id}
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
                  changeDictionary({ type: 'prefer', id: p.id })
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
              <span className="min-w-0 flex-1 break-words text-sm" data-hint={providerHint(p)}>{name}</span>
              {keyBased && (
                <button
                  className="shrink-0 text-xs text-primary underline-offset-2 hover:underline"
                  onClick={() => openKeyDialog(p.id)}
                >
                  {p.appId ? '修改密钥' : '配置密钥'}
                </button>
              )}
              {isCustom && (
                <button
                  className="shrink-0 text-xs text-destructive underline-offset-2 hover:underline"
                  onClick={() => {
                    changeDictionary({ type: 'remove', id: p.id })
                    toast.info(`已移除「${name}」`)
                  }}
                >
                  移除
                </button>
              )}
              <Switch
                checked={p.enabled}
                onCheckedChange={(on) => toggleProvider(p, on)}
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
            onClick={() => openKeyDialog(preset.id)}
          >
            + {preset.label}
          </Button>
        ))}
        <Button
          variant="outline"
          size="sm"
          className="pressable"
          onClick={() => setCustomOpen(true)}
        >
          + 自定义 API
        </Button>
      </div>

      {/* key dialog for registered providers */}
      <Dialog
        open={keyTarget !== null}
        onOpenChange={(o) => !o && setKeyTarget(null)}
      >
        <DialogContent className="provider-dialog">
          <DialogHeader>
            <DialogTitle>配置「{keyTarget?.label}」</DialogTitle>
            <DialogDescription className="sr-only">
              保存后启用此词典。
            </DialogDescription>
          </DialogHeader>
          <div className="provider-fields">
            <div className="space-y-2">
              <Label>{keyTarget?.appIdLabel}</Label>
              <Input aria-label={keyTarget?.appIdLabel}
                value={appId}
                onChange={(e) => setAppId(e.target.value)}
                placeholder="例如 20240101000xxxxxx"
              />
            </div>
            <div className="space-y-2">
              <Label>{keyTarget?.apiKeyLabel}</Label>
              <Input aria-label={keyTarget?.apiKeyLabel}
                type="password"
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                placeholder="应用密钥"
              />
            </div>
          </div>
          <DialogFooter>
            <Button
              variant="ghost"
              className="pressable"
              onClick={() => setKeyTarget(null)}
            >
              取消
            </Button>
            <Button className="pressable" onClick={saveKeys}>
              保存并启用
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* custom provider dialog */}
      <Dialog open={customOpen} onOpenChange={setCustomOpen}>
        <DialogContent className="provider-dialog">
          <DialogHeader>
            <DialogTitle>添加自定义查词 API</DialogTitle>
            <DialogDescription>
              HTTPS 地址可用 {'{word}'}、{'{appid}'} 和 {'{key}'}。
            </DialogDescription>
          </DialogHeader>
          <div className="provider-fields">
            <div className="space-y-2">
              <Label>名称</Label>
              <Input aria-label="名称"
                value={custom.label}
                onChange={(e) => setCustom({ ...custom, label: e.target.value })}
                placeholder="例如 我的词典 API"
              />
            </div>
            <div className="space-y-2">
              <Label>接口地址模板</Label>
              <Input aria-label="接口地址模板"
                value={custom.endpoint}
                onChange={(e) => setCustom({ ...custom, endpoint: e.target.value })}
                placeholder="https://api.example.com/dict?w={word}"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-2">
                <Label>App ID（可选）</Label>
                <Input aria-label="App ID（可选）" value={custom.appId} onChange={(e) => setCustom({ ...custom, appId: e.target.value })} />
              </div>
              <div className="space-y-2">
                <Label>密钥（可选）</Label>
                <Input aria-label="密钥（可选）" type="password" value={custom.apiKey} onChange={(e) => setCustom({ ...custom, apiKey: e.target.value })} />
              </div>
            </div>
            <div className="space-y-2">
              <Label>释义字段路径（可选）</Label>
              <Input aria-label="释义字段路径（可选）"
                value={custom.glossPath}
                onChange={(e) => setCustom({ ...custom, glossPath: e.target.value })}
                placeholder="例如 data.translation"
              />
            </div>
          </div>
          <DialogFooter>
            <Button
              variant="ghost"
              className="pressable"
              onClick={() => setCustomOpen(false)}
            >
              取消
            </Button>
            <Button className="pressable" onClick={saveCustom}>
              添加
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
})
