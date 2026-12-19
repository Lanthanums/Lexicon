import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ArrowRight, Check, ChevronLeft, CircleCheckIcon, Layers3, Link2, List, Refresh, SlidersHorizontal, X } from '@/components/ui/icons'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { useReducedMotion } from '@/hooks/useReducedMotion'
import { LibraryProvider } from '@/store/library'
import { createGuideLibrary, GUIDE_INITIAL_LEVEL, LESSONS, type GuideTask } from './tutorial'
import { TABS } from './navigation'
import { tourDone } from '@/platform/preferences'
import GuideBook from './GuideBook'
import GuideGesture from './GuideGesture'
import './guided-tour.css'

const Management = lazy(() => import('./Management'))
const icons = { word: Link2, card: Layers3, sort: List, mastery: SlidersHorizontal } satisfies Record<GuideTask, typeof Link2>
type Page = 'overview' | 'directory' | 'finish' | GuideTask

function terms(text: string) {
  return text.split(/([a-z]+)/).map((part, i) =>
    i % 2 ? <span key={i} lang="en" className="font-word">{part}</span> : part)
}

function Practice({ id, onResult }: { id: GuideTask; onResult: (id: GuideTask, completed: boolean) => void }) {
  const [library] = useState(createGuideLibrary)
  const [result, setResult] = useState({ completed: false, feedback: '' })
  const [demo, setDemo] = useState(false)
  const [previewLevel, setPreviewLevel] = useState<number>()
  const reduced = useReducedMotion()
  const [attempt, setAttempt] = useState(0)
  const lesson = LESSONS.find(item => item.id === id)!
  const report = useCallback((completed: boolean, feedback: string) => {
    setDemo(false)
    setResult({ completed, feedback })
    onResult(id, completed)
  }, [id, onResult])

  useEffect(() => {
    if (!demo) return
    const timers = [setTimeout(() => setDemo(false), 3400)]
    if (id === 'mastery') {
      if (!reduced) timers.push(
        setTimeout(() => setPreviewLevel(GUIDE_INITIAL_LEVEL), 1440),
        setTimeout(() => setPreviewLevel(GUIDE_INITIAL_LEVEL + 1), 2040),
      )
      timers.push(setTimeout(() => setPreviewLevel(GUIDE_INITIAL_LEVEL + 2), reduced ? 480 : 2480))
    }
    return () => {
      timers.forEach(clearTimeout)
      setPreviewLevel(undefined)
    }
  }, [demo, id, reduced])

  function takeControl(event: React.SyntheticEvent) {
    if (event.target instanceof Element && !event.target.closest('.guide-choices')) setDemo(false)
  }

  function replay() {
    report(false, '')
    setAttempt(n => n + 1)
  }

  return <>
    <div className="guide-instruction">
      <DialogTitle tabIndex={-1}>{terms(lesson.goal)}</DialogTitle>
      <DialogDescription>{terms(lesson.instruction)}</DialogDescription>
    </div>
    <div className="guide-practice" onPointerDownCapture={takeControl} onKeyDownCapture={takeControl}>
      <Suspense fallback={<span role="status">正在加载示例词库…</span>}>
        <LibraryProvider key={attempt} initialState={library} persist={false}>
          <Management practice={{ ...lesson, report, preview: demo, previewLevel: demo ? previewLevel : undefined }} />
        </LibraryProvider>
        {demo && previewLevel === undefined && <GuideGesture id={id}/>}
      </Suspense>
    </div>
    <div className="guide-response">
      <p role="status" data-success={result.completed}>
        {result.completed && <CircleCheckIcon/>}
        {terms(result.feedback || lesson.hint)}
      </p>
      {result.completed
        ? <button onClick={replay}><Refresh/>重新练习</button>
        : <button onClick={() => setDemo(value => !value)} aria-pressed={demo}>
          {demo ? '停止演示' : '查看演示'}
        </button>}
    </div>
  </>
}

export default function GuidedTour({ onFinish }: { onFinish: (completed: boolean) => void }) {
  const [page, setPage] = useState<Page>(() => tourDone() ? 'directory' : 'overview')
  const [done, setDone] = useState<GuideTask[]>([])
  const panel = useRef<HTMLDivElement>(null)
  const [origin] = useState(() => document.activeElement)
  const index = LESSONS.findIndex(item => item.id === page)
  const lesson = LESSONS[index]
  const finish = page === 'finish'
  const overview = page === 'overview'
  const allDone = done.length === LESSONS.length
  const record = useCallback((id: GuideTask, completed: boolean) => {
    setDone(ids => {
      if (ids.includes(id) === completed) return ids
      return completed ? [...ids, id] : ids.filter(item => item !== id)
    })
  }, [])
  const first = LESSONS.find(item => !done.includes(item.id)) ?? LESSONS[0]
  const next = LESSONS[index + 1]
  const exit = () => onFinish(allDone)
  const advance = () => setPage(next?.id ?? 'finish')

  useLayoutEffect(() => {
    panel.current?.scrollTo(0, 0)
    panel.current?.querySelector<HTMLElement>('[data-slot="dialog-title"]')?.focus({ preventScroll: true })
  }, [page])

  return <Dialog open onOpenChange={open => { if (!open) exit() }}>
    <DialogContent ref={panel} showCloseButton={false} data-guide-step={page}
      className="guided-tour guide-panel" data-lesson={!!lesson}
      onOpenAutoFocus={event => {
        event.preventDefault()
        panel.current?.querySelector<HTMLElement>('[data-slot="dialog-title"]')?.focus()
      }}
      onCloseAutoFocus={event => {
        event.preventDefault()
        if (origin instanceof HTMLElement && origin.isConnected) origin.focus({ preventScroll: true })
      }}
      onPointerDownOutside={event => event.preventDefault()}>
      <button className="guide-close" aria-label="退出教学" onClick={exit}><X/></button>
      {!lesson ? <div className="guide-intro">
        <div className="guide-art" aria-hidden="true">
          <GuideBook/>
          <span className="font-word">Lexicon</span>
        </div>
        <div className="guide-summary">
          <DialogTitle tabIndex={-1}>{finish ? allDone ? '已完成全部练习' : '练习记录' : '互动使用教学'}</DialogTitle>
          {finish
            ? <DialogDescription>{allDone ? '示例词库已清除，个人词库未更改。' : `已完成 ${done.length} / ${LESSONS.length} 项练习。选择项目可继续练习。`}</DialogDescription>
            : <div role="group" aria-label="教学内容" className="guide-switch">
              <button aria-pressed={overview} onClick={() => setPage('overview')}>功能概览</button>
              <button aria-pressed={!overview} onClick={() => setPage('directory')}>操作练习</button>
              <DialogDescription className="sr-only">{LESSONS.length} 项练习均使用临时示例词库。</DialogDescription>
            </div>}
          <div className="guide-directory" key={page}>
            {overview ? TABS.map(({ id, icon: Icon, caption, description }) =>
              <section key={id}><Icon/><div><h3>{caption}</h3><p>{description}</p></div></section>
            ) : LESSONS.map(({ id, title }) => {
              const Icon = icons[id]
              return <button key={id} onClick={() => setPage(id)}>
                <Icon/><span>{title}</span>
                {done.includes(id) ? <><Check/><span className="sr-only">已完成</span></> :
                  finish ? <small>未完成</small> : <ArrowRight/>}
              </button>
            })}
          </div>
          <div className="guide-actions">
            {finish ? <>
              <Button variant="ghost" onClick={() => { setDone([]); setPage('directory') }}>重新练习</Button>
              <Button onClick={exit}>结束教学</Button>
            </> : <>
              <Button variant="ghost" onClick={exit}>跳过教学</Button>
              <Button onClick={() => setPage(first.id)}>{allDone ? '再次练习' : done.length ? '继续练习' : '开始练习'}<ArrowRight/></Button>
            </>}
          </div>
        </div>
      </div> : <div className="guide-lesson">
        <div className="guide-breadcrumb">
          <button onClick={() => setPage('directory')}><ChevronLeft/>练习目录</button>
          <span>示例词库 · {index + 1} / {LESSONS.length}</span>
        </div>
        <nav className="guide-steps" aria-label="练习进度">
          {LESSONS.map(({ id, title }) => <button key={id} aria-current={id === page ? 'step' : undefined}
            data-done={done.includes(id)} onClick={() => setPage(id)}>
            {done.includes(id) && <Check/>}{title}
          </button>)}
        </nav>
        <Practice key={lesson.id} id={lesson.id} onResult={record}/>
        <div className="guide-actions">
          <Button variant="ghost" onClick={() => setPage(LESSONS[index - 1]?.id ?? 'overview')}>
            {index ? '上一项' : '功能概览'}
          </Button>
          {done.includes(lesson.id)
            ? <Button onClick={advance}>{next ? '下一项' : '查看结果'}<ArrowRight/></Button>
            : <Button variant="ghost" onClick={advance}>跳过练习<ArrowRight/></Button>}
        </div>
      </div>}
    </DialogContent>
  </Dialog>
}
