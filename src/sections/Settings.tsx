import { SETTINGS, type SettingsSection } from './navigation'
import { learningProgress } from '@/lib/learn'
import { matchesPreview, type ClusterPreview } from '@/lib/libraryEdits'
import Appearance from '@/sections/Appearance'
import { APP_VERSION, APP_VERSION_LABEL } from '@/lib/version'
import SynonymSettings from '@/sections/SynonymSettings'
import { LibraryBig, SlidersHorizontal, HelpCircle } from '@/components/ui/icons'
import DataTransfer from './DataTransfer'
import { memo, useEffect, useMemo, useState } from 'react'
import { toast } from 'sonner'
import { notifyManagementChange } from './managementFeedback'
import { useLibrary } from '@/store/libraryContext'
import DictionarySettings from './DictionarySettings'
import { isShapeThreshold, SHAPE_THRESHOLD } from '@/lib/similarity'
import { previewClusters } from '@/platform/libraryWorkers'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Slider } from '@/components/ui/slider'
import { Switch } from '@/components/ui/switch'
import { Separator } from '@/components/ui/separator'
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
  const { untilNext } = learningProgress(addCount)

  return (
    <div
      className="settings-card"
      style={{ transitionDelay: '60ms' }}
    >
      <div className="settings-row">
        <div><h3 className="settings-title"><SlidersHorizontal />自动分组建议</h3>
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
            {traces.map((tr, index) => {
              const delta = tr.suggested - tr.previous
              return (
                <li
                  key={`${index}:${tr.id}`}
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
                  ) : !isShapeThreshold(tr.suggested) ? (
                    <span className="shrink-0 text-xs text-muted-foreground">超出范围</span>
                  ) : (
                    <button
                      className="shrink-0 text-xs text-primary underline-offset-2 hover:underline"
                      onClick={() => applyTrace(tr)}
                    >
                      采用
                    </button>
                  )}
                  <button
                    className="shrink-0 text-xs text-muted-foreground underline-offset-2 transition-colors duration-150 hover:text-destructive hover:underline"
                    onClick={() => removeTrace(tr)}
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

export default function Settings({
  onReplayTour, destination,
}: {
  onReplayTour: () => void
  destination?: SettingsSection
}) {
  const { librarySignal } = useLibrary()
  // The settings page stays open after a replacement. Scope every library form
  // to the same identity so drafts, dialogs and previews are released together.
  const [forms, setForms] = useState({ owner: librarySignal, key: 0 })
  if (forms.owner !== librarySignal) setForms({ owner: librarySignal, key: forms.key + 1 })

  useEffect(() => {
    if (!destination) return
    const heading = document.getElementById(destination.id)
    if (heading) {
      heading.tabIndex = -1
      heading.focus({preventScroll:true})
      heading.scrollIntoView({block:'center'})
    }
  }, [destination])

  return (
    <div className="settings-layout">
      <Appearance />
      <LibrarySettings key={forms.key} />
      <section className="settings-card settings-help" aria-labelledby="help-title">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div><h3 id="help-title" className="settings-title"><HelpCircle />帮助与关于</h3><p className="settings-description" data-app-version={APP_VERSION}>Lexicon {APP_VERSION_LABEL}</p></div>
          <Button variant="outline" onClick={onReplayTour}>互动使用教学</Button>
        </div>
      </section>
    </div>
  )
}

function LibrarySettings() {
  const { state, setThreshold, recluster, librarySignal } = useLibrary()
  const t = state.settings.threshold
  const [draft, setDraft] = useState<number | null>(null)
  const shown = draft ?? t

  const hasWords = useMemo(() => Object.keys(state.words).length > 0, [state.words])

  const [calculation, setCalculation] = useState<ClusterPreview | null>(null)
  const current = matchesPreview(calculation, state, shown) ? calculation : null
  const clusters = current?.clusters
  const preview = useMemo(() => {
    if (!clusters) return null
    const multi = clusters.filter(group => group.length > 1)
    return { total: clusters.length, multi: multi.length, grouped: multi.reduce((count, group) => count + group.length, 0) }
  }, [clusters])

  useEffect(() => {
    if (!hasWords) return
    const controller = new AbortController()
    const input = { words: state.words, groups: state.groups, threshold: shown }
    const timer = window.setTimeout(() => {
      void previewClusters(input, controller.signal).then(
        clusters => { if (!controller.signal.aborted) setCalculation({ ...input, clusters }) },
        () => { if (!controller.signal.aborted) setCalculation(input) },
      )
    }, 150)
    return () => { window.clearTimeout(timer); controller.abort() }
  }, [hasWords, state.words, state.groups, shown])

  function fuzzyLabel(v: number): string {
    if (v <= 0.58) return '非常宽松 · 更容易匹配，建议检查分组结果'
    if (v <= 0.68) return '宽松 · 接受较多字形差异'
    if (v <= 0.78) return '适中 · 兼顾匹配范围与相似程度'
    if (v <= 0.88) return '严格 · 需要较高的字形相似度'
    return '非常严格 · 仅接受高度相似的匹配'
  }

  return (
    <>
      <section className="settings-card" aria-labelledby={SETTINGS.shape.id}>
        <div className="settings-row">
          <div><h3 id={SETTINGS.shape.id} className="settings-title"><LibraryBig />{SETTINGS.shape.label}</h3>
          </div>
          <div className="settings-control space-y-3">
            <div className="flex items-baseline justify-between"><Label id="threshold-label" data-hint={fuzzyLabel(shown)}>匹配阈值</Label><span className="text-base font-medium tabular-nums">{shown.toFixed(2)}</span></div>
            <Slider aria-labelledby="threshold-label" value={[shown]} min={SHAPE_THRESHOLD.min} max={SHAPE_THRESHOLD.max} step={SHAPE_THRESHOLD.step}
              onValueChange={([v]) => setDraft(v)} onValueCommit={([v]) => { setThreshold(v); setDraft(null); toast.info(`阈值已调整为 ${v.toFixed(2)}`, { id: 'shape-threshold', description: '新录入的词将按新阈值归组' }) }} />

          </div>
        </div>
        <div className="settings-detail flex flex-wrap items-center justify-end gap-6">
          <p className="min-w-0 text-sm text-muted-foreground">{preview ? `${preview.multi} 个多词组 · ${preview.grouped} 词` : hasWords ? (current ? '分组预览未能完成。' : '正在计算分组预览…') : ''}</p>
          <AlertDialog><AlertDialogTrigger asChild><Button variant="outline" disabled={!clusters || shown !== t}>重新分组形近词</Button></AlertDialogTrigger>
            <AlertDialogContent><AlertDialogHeader><AlertDialogTitle>重新分组？</AlertDialogTitle><AlertDialogDescription>将以阈值 {shown.toFixed(2)} 重新计算所有单词的形近关系，保留手动形近组。近义关系与学习记录保持。</AlertDialogDescription></AlertDialogHeader>
              <AlertDialogFooter><AlertDialogCancel>取消</AlertDialogCancel><AlertDialogAction disabled={!clusters || shown !== t} onClick={() => {
                if (!clusters) return
                try {
                  const undo = recluster(current)
                  notifyManagementChange(librarySignal, '已按当前阈值重新分组', undo, '手动形近组、近义关系与学习记录保持不变。')
                }
                catch (error) { toast.error(error instanceof Error ? error.message : '重新分组未完成') }
              }}>重新分组</AlertDialogAction></AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </div>
      </section>

      <LearningCard />
      <SynonymSettings />
      <DictionarySettings />
      <DataTransfer />
    </>
  )
}
