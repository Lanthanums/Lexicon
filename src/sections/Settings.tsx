import Appearance from '@/sections/Appearance'
import { APP_VERSION, APP_VERSION_LABEL } from '@/lib/version'
import SynonymSettings from '@/sections/SynonymSettings'
import { Database, LibraryBig, SlidersHorizontal, BookOpen, CircleHelp, Download, Upload } from '@/components/ui/icons'
import DataTransfer, {OpenDataFolder} from '@/sections/DataTransfer'
import { notifyLibraryImport } from './backupFeedback'
import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { useLibrary } from '@/store/libraryContext'
import type { DictProviderConfig } from '@/types'
import { CREDENTIAL_DICTIONARIES, builtInDictionary } from '@/lib/dictionaryProviders'
import { SHAPE_THRESHOLD, type ReclusterRequest } from '@/lib/similarity'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Slider } from '@/components/ui/slider'
import { Switch } from '@/components/ui/switch'
import { Separator } from '@/components/ui/separator'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog'

/* ---------------- threshold learning ---------------- */

function fmtTraceTime(ts: number): string {
  const d = new Date(ts)
  return `${d.getMonth() + 1}月${d.getDate()}日 ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

const LearningCard = memo(function LearningCard() {
  const {
    state,
    setLearningEnabled,
    applyTrace,
    removeTrace,
    clearTraces,
  } = useLibrary()
  const { enabled, addCount, traces } = state.learning
  const untilNext = 50 - (addCount % 50)

  return (
    <div
      className="settings-card"
      style={{ transitionDelay: '60ms' }}
    >
      <div className="settings-row">
        <div><h3 className="settings-title"><SlidersHorizontal size={18} />自动分组建议</h3>
          {enabled && <p className="mt-2 ml-9 text-xs text-muted-foreground">{addCount} 次录入 · 距下次建议 {untilNext} 次</p>}
        </div>
        <Switch checked={enabled} onCheckedChange={on => { setLearningEnabled(on); toast.info(on ? '分组建议已开启' : '分组建议已关闭', { id: 'learning-enabled' }) }} aria-label="自动分组建议开关" />
      </div>

      {traces.length > 0 && (
        <details className="mt-5 ml-9">
          <summary className="cursor-pointer text-sm font-medium">建议记录（{traces.length}）</summary>
          <Separator className="my-4" />
          <div className="mb-2 flex items-center justify-between">
            <Label>历史建议</Label>
            <button
              className="text-xs text-muted-foreground underline-offset-2 transition-colors duration-150 hover:text-destructive hover:underline"
              onClick={() => {
                clearTraces()
                toast.info('建议记录已清空')
              }}
            >
              清空
            </button>
          </div>
          <ul className="space-y-2">
            {traces.map((tr) => {
              const delta = tr.suggested - tr.previous
              return (
                <li
                  key={tr.id}
                  className="flex items-center gap-3 py-3"
                >
                  <div className="min-w-0 flex-1">
                    <div className="text-sm">
                      建议{' '}
                      <span className="font-word font-medium tabular-nums">
                        {tr.suggested.toFixed(2)}
                      </span>
                      <span className="ml-2 text-xs text-muted-foreground">
                        当时 {tr.previous.toFixed(2)}（
                        {delta > 0 ? '+' : ''}
                        {delta.toFixed(2)}）
                      </span>
                    </div>
                    <div className="mt-1 text-xs text-muted-foreground">
                      {fmtTraceTime(tr.at)} · {tr.wordCount} 词 / {tr.groupCount}{' '}
                      组 · 拟合度 {(tr.f1 * 100).toFixed(0)}%
                    </div>
                  </div>
                  {tr.applied ? (
                    <span className="shrink-0 text-xs text-primary">已采用</span>
                  ) : (
                    <button
                      className="shrink-0 text-xs text-primary underline-offset-2 hover:underline"
                      onClick={() => applyTrace(tr.id)}
                    >
                      采用
                    </button>
                  )}
                  <button
                    className="shrink-0 text-xs text-muted-foreground underline-offset-2 transition-colors duration-150 hover:text-destructive hover:underline"
                    onClick={() => removeTrace(tr.id)}
                    aria-label="删除此痕迹"
                  >
                    删除
                  </button>
                </li>
              )
            })}
          </ul>
        </details>
      )}
    </div>
  )
})

/* ---------------- dict provider settings ---------------- */

/** key-requiring presets the user can opt into */
const OPTIONAL_PRESETS = Object.values(CREDENTIAL_DICTIONARIES)

function providerHint(provider: DictProviderConfig): string {
  const builtIn = builtInDictionary(provider.id)
  if (builtIn) return builtIn.hint
  const credentialPreset = OPTIONAL_PRESETS.find(preset => preset.id === provider.id)
  if (credentialPreset) return provider.appId ? '已配置密钥' : credentialPreset.hint
  return provider.endpoint ?? '自定义接口'
}

const DictProviderCard = memo(function DictProviderCard() {
  const {
    state,
    updateDictProvider,
    addDictProvider,
    removeDictProvider,
    setPrimaryProvider,
  } = useLibrary()
  const providers = state.settings.dictProviders

  const [keyTarget, setKeyTarget] = useState<{
    id: string
    label: string
    appIdLabel: string
    apiKeyLabel: string
  } | null>(null)
  const [appId, setAppId] = useState('')
  const [apiKey, setApiKey] = useState('')

  const [customOpen, setCustomOpen] = useState(false)
  const [cLabel, setCLabel] = useState('')
  const [cEndpoint, setCEndpoint] = useState('')
  const [cAppId, setCAppId] = useState('')
  const [cKey, setCKey] = useState('')
  const [cGlossPath, setCGlossPath] = useState('')

  const missingPresets = OPTIONAL_PRESETS.filter(
    (preset) => !providers.some((p) => p.id === preset.id),
  )

  function openKeyDialog(presetId: string) {
    const preset = OPTIONAL_PRESETS.find((x) => x.id === presetId)
    const existing = providers.find((p) => p.id === presetId)
    if (!preset) return
    setKeyTarget({ ...preset })
    setAppId(existing?.appId ?? '')
    setApiKey(existing?.apiKey ?? '')
  }

  function saveKeys() {
    if (!keyTarget) return
    if (!appId.trim() || !apiKey.trim()) {
      toast.error('请填写完整的 ID 与密钥')
      return
    }
    const existing = providers.some((p) => p.id === keyTarget.id)
    if (existing) {
      updateDictProvider(keyTarget.id, {
        appId: appId.trim(),
        apiKey: apiKey.trim(),
        enabled: true,
      })
    } else {
      addDictProvider({
        id: keyTarget.id,
        label: keyTarget.label,
        enabled: true,
        appId: appId.trim(),
        apiKey: apiKey.trim(),
      })
    }
    toast.success(`「${keyTarget.label}」已启用`)
    setKeyTarget(null)
  }

  function toggleProvider(p: DictProviderConfig, on: boolean) {
    // enabling a key-based provider without keys → ask for them first
    const needsKeys = OPTIONAL_PRESETS.some((x) => x.id === p.id)
    if (on && needsKeys && (!p.appId || !p.apiKey)) {
      openKeyDialog(p.id)
      return
    }
    updateDictProvider(p.id, { enabled: on })
  }

  function saveCustom() {
    if (!cEndpoint.trim() || !cEndpoint.includes('{word}')) {
      toast.error('接口地址必须包含 {word} 占位符')
      return
    }
    addDictProvider({
      id: 'custom-' + Date.now().toString(36),
      label: cLabel.trim() || '自定义 API',
      enabled: true,
      endpoint: cEndpoint.trim(),
      appId: cAppId.trim() || undefined,
      apiKey: cKey.trim() || undefined,
      glossPath: cGlossPath.trim() || undefined,
    })
    toast.success('自定义 API 已添加')
    setCustomOpen(false)
    setCLabel('')
    setCEndpoint('')
    setCAppId('')
    setCKey('')
    setCGlossPath('')
  }

  return (
    <div
      data-guide="dictionary" className="settings-card"
      style={{ transitionDelay: '120ms' }}
    >
      <h3 id="dictionary-title" className="settings-title"><BookOpen size={18} />在线词典</h3>

      <ul className="mt-4 space-y-2">
        {providers.map((p) => {
          const name = builtInDictionary(p.id)?.name ?? p.label
          const keyBased = OPTIONAL_PRESETS.some((x) => x.id === p.id)
          const isCustom = p.id.startsWith('custom-')
          const isPrimary = p.enabled && providers.find(item => item.enabled)?.id === p.id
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
                  setPrimaryProvider(p.id)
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
                    removeDictProvider(p.id)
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
                value={cLabel}
                onChange={(e) => setCLabel(e.target.value)}
                placeholder="例如 我的词典 API"
              />
            </div>
            <div className="space-y-2">
              <Label>接口地址模板</Label>
              <Input aria-label="接口地址模板"
                value={cEndpoint}
                onChange={(e) => setCEndpoint(e.target.value)}
                placeholder="https://api.example.com/dict?w={word}"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-2">
                <Label>App ID（可选）</Label>
                <Input aria-label="App ID（可选）" value={cAppId} onChange={(e) => setCAppId(e.target.value)} />
              </div>
              <div className="space-y-2">
                <Label>密钥（可选）</Label>
                <Input aria-label="密钥（可选）" type="password" value={cKey} onChange={(e) => setCKey(e.target.value)} />
              </div>
            </div>
            <div className="space-y-2">
              <Label>释义字段路径（可选）</Label>
              <Input aria-label="释义字段路径（可选）"
                value={cGlossPath}
                onChange={(e) => setCGlossPath(e.target.value)}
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

export default function Settings({
  onReplayTour, destination,
}: {
  onReplayTour?: () => void
  destination?: { id: string } | null
}) {
  const { state, setThreshold, recluster, importState, clearAll } = useLibrary()
  useEffect(() => {
    if (!destination) return
    const heading = document.getElementById(destination.id)
    if (heading) {
      heading.tabIndex = -1
      heading.focus({preventScroll:true})
      heading.scrollIntoView({block:'center'})
    }
  }, [destination])
  const t = state.settings.threshold
  const fileRef = useRef<HTMLInputElement>(null)
  const [draft, setDraft] = useState<number | null>(null)
  const [pendingImport, setPendingImport] = useState<{ name: string; text: string } | null>(null)
  const shown = draft ?? t

  const wordList = useMemo(() => Object.values(state.words), [state.words])

  const [calculation, setCalculation] = useState<{
    words: typeof state.words
    groups: typeof state.groups
    threshold: number
    clusters?: string[][]
  } | null>(null)
  const current = calculation?.words === state.words && calculation.groups === state.groups &&
    calculation.threshold === shown ? calculation : null
  const clusters = current?.clusters
  const preview = useMemo(() => {
    if (!clusters) return null
    const multi = clusters.filter(group => group.length > 1)
    return { total: clusters.length, multi: multi.length, grouped: multi.reduce((count, group) => count + group.length, 0) }
  }, [clusters])

  useEffect(() => {
    if (!wordList.length) return
    let worker: Worker | undefined
    const timer = window.setTimeout(() => {
      worker = new Worker(new URL('../lib/recluster.worker.ts', import.meta.url), { type: 'module' })
      worker.onmessage = (event: MessageEvent<string[][]>) => {
        setCalculation({ words: state.words, groups: state.groups, threshold: shown, clusters: event.data })
        worker?.terminate()
      }
      worker.onerror = () => {
        setCalculation({ words: state.words, groups: state.groups, threshold: shown })
        worker?.terminate()
      }
      worker.postMessage({
        words: wordList.map(({ id, text, phonetic }) => ({ id, text, phonetic })),
        threshold: shown,
        locked: Object.values(state.groups).filter(group => group.manual && group.wordIds.length > 1).map(group => group.wordIds),
      } satisfies ReclusterRequest)
    }, 150)
    return () => { window.clearTimeout(timer); worker?.terminate() }
  }, [wordList, state.words, state.groups, shown])

  function fuzzyLabel(v: number): string {
    if (v <= 0.58) return '非常宽松 · 更容易匹配，建议检查分组结果'
    if (v <= 0.68) return '宽松 · 接受较多字形差异'
    if (v <= 0.78) return '适中 · 兼顾匹配范围与相似程度'
    if (v <= 0.88) return '严格 · 需要较高的字形相似度'
    return '非常严格 · 仅接受高度相似的匹配'
  }

  function exportJson() {
    const blob = new Blob([JSON.stringify(state, null, 2)], {
      type: 'application/json',
    })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `lexicon-backup-${new Date().toISOString().slice(0, 10)}.json`
    a.click()
    URL.revokeObjectURL(url)
  }

  return (
    <div className="settings-layout">
      <Appearance />
      <section className="settings-card" aria-labelledby="shape-settings-title">
        <div className="settings-row">
          <div><h3 id="shape-settings-title" className="settings-title"><LibraryBig size={18} />形近词分组</h3>
          </div>
          <div className="settings-control space-y-3">
            <div className="flex items-baseline justify-between"><Label id="threshold-label" data-hint={fuzzyLabel(shown)}>匹配阈值</Label><span className="text-base font-medium tabular-nums">{shown.toFixed(2)}</span></div>
            <Slider aria-labelledby="threshold-label" value={[shown]} min={SHAPE_THRESHOLD.min} max={SHAPE_THRESHOLD.max} step={SHAPE_THRESHOLD.step}
              onValueChange={([v]) => setDraft(v)} onValueCommit={([v]) => { setThreshold(v); setDraft(null); toast.info(`阈值已调整为 ${v.toFixed(2)}`, { id: 'shape-threshold', description: '新录入的词将按新阈值归组' }) }} />

          </div>
        </div>
        <div className="settings-detail flex flex-wrap items-center justify-end gap-6">
          <p className="min-w-0 text-sm text-muted-foreground">{preview ? `${preview.multi} 个多词组 · ${preview.grouped} 词` : wordList.length ? (current ? '分组预览未能完成。' : '正在计算分组预览…') : ''}</p>
          <AlertDialog><AlertDialogTrigger asChild><Button variant="outline" disabled={!clusters || shown !== t}>重新分组形近词</Button></AlertDialogTrigger>
            <AlertDialogContent><AlertDialogHeader><AlertDialogTitle>重新分组？</AlertDialogTitle><AlertDialogDescription>将以阈值 {shown.toFixed(2)} 重新计算所有单词的形近关系，保留手动形近组。近义关系与学习记录保持。</AlertDialogDescription></AlertDialogHeader>
              <AlertDialogFooter><AlertDialogCancel>取消</AlertDialogCancel><AlertDialogAction disabled={!clusters || shown !== t} onClick={() => {
                if (!clusters) return
                try {
                  const undo = recluster(state, clusters)
                  toast.success('已按当前阈值重新分组', { description: '手动形近组、近义关系与学习记录保持不变。', duration: 10000, action: { label: '撤销', onClick: undo } })
                }
                catch (error) { toast.error(error instanceof Error ? error.message : '重新分组未完成') }
              }}>重新分组</AlertDialogAction></AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </div>
      </section>

      {/* threshold learning */}
      <LearningCard />
      <SynonymSettings />

      {/* dict providers */}
      <DictProviderCard />
      {/* data */}
      <div
        data-guide="backup" className="settings-card"
        style={{ transitionDelay: '180ms' }}
      >
        <h3 id="backup-title" className="settings-title"><Database size={18} />数据与备份</h3>
        <div className="backup-top mt-5"><div className="backup-primary-actions flex flex-wrap gap-2">
          <Button variant="outline" className="pressable" onClick={exportJson}>
            <Download size={16} />导出备份
          </Button>
          <Button
            variant="outline"
            className="pressable"
            onClick={() => fileRef.current?.click()}
          >
            <Upload size={16} />导入备份
          </Button>
          <input
            ref={fileRef}
            type="file"
            accept="application/json"
            className="hidden"
            onChange={async (e) => {
              const file = e.target.files?.[0]
              e.target.value = ''
              if (!file) return
              try { setPendingImport({ name: file.name, text: await file.text() }) }
              catch { toast.error('无法读取备份文件，请重新选择') }
            }}
          />
        </div><OpenDataFolder/></div>
        <AlertDialog open={pendingImport !== null} onOpenChange={open => { if (!open) setPendingImport(null) }}>
          <AlertDialogContent>
            <AlertDialogHeader><AlertDialogTitle>导入备份？</AlertDialogTitle><AlertDialogDescription className="break-all">将导入「{pendingImport?.name}」，替换当前单词、分组和学习记录。当前词库会保存为导入前副本，供之后恢复。</AlertDialogDescription></AlertDialogHeader>
            <AlertDialogFooter><AlertDialogCancel>取消</AlertDialogCancel><AlertDialogAction onClick={async () => {
              notifyLibraryImport(pendingImport ? await importState(pendingImport.text) : 'invalid', 'import')
              setPendingImport(null)
            }}>确认导入</AlertDialogAction></AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>

        {!!state.relationArchive?.length && <div className="mt-4 py-4 text-sm"><p>关系归档 · {state.relationArchive.length} 项（含原成员和笔记）</p><Button variant="outline" size="sm" className="mt-2" onClick={() => { const url=URL.createObjectURL(new Blob([JSON.stringify(state.relationArchive,null,2)],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download='lexicon-relation-archive.json';a.click();URL.revokeObjectURL(url) }}>导出关系归档</Button></div>}
        <p className="mt-3 text-xs leading-5 text-muted-foreground">备份文件可能包含词典密钥。</p>
        <div className="backup-maintenance mt-8"><DataTransfer/><div className="backup-delete">
        <AlertDialog>
          <AlertDialogTrigger asChild>
            <Button
              variant="ghost"
              className="pressable text-destructive hover:text-destructive"
            >
              清空全部数据
            </Button>
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>清空词库？</AlertDialogTitle>
              <AlertDialogDescription>
                将删除全部 {Object.keys(state.words).length} 个单词、分组与练习记录，且无法恢复。建议先导出备份。
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel className="pressable">取消</AlertDialogCancel>
              <AlertDialogAction
                className="pressable bg-destructive text-destructive-foreground hover:bg-destructive/90"
                onClick={() => {
                  clearAll()
                  toast.info('词库已清空')
                }}
              >
                全部清空
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog></div></div>
      </div>
      <section className="settings-card settings-help" aria-labelledby="help-title">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div><h3 id="help-title" className="settings-title"><CircleHelp size={18} />帮助与关于</h3><p className="settings-description" data-app-version={APP_VERSION}>Lexicon {APP_VERSION_LABEL}</p></div>
          <Button variant="outline" onClick={onReplayTour}>互动使用教学</Button>
        </div>
      </section>
    </div>
  )
}
