import { Suspense, useCallback, useLayoutEffect, useRef, useState } from 'react'
import { ArrowRight, Check, ChevronLeft, Layers3, Link2, List, SlidersHorizontal, X } from '@/components/ui/icons'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { lazySection } from '@/components/ui/lazySection'
import { LESSONS, type GuideTask } from './tutorial'
import { TABS } from './navigation'
import { tourDone } from '@/platform/preferences'
import GuideBook from './GuideBook'
import GuideTerms from './GuideTerms'
import './guided-tour.css'

const Practice = lazySection(() => import('./GuidePractice'), () => (
  <p className="my-10 text-center text-sm text-balance text-muted-foreground" role="alert">
    示例词库暂时无法加载。请保存修改后重新打开应用。
  </p>
))
const icons = { word: Link2, card: Layers3, sort: List, mastery: SlidersHorizontal } satisfies Record<GuideTask, typeof Link2>
type Page = 'overview' | 'directory' | 'finish' | GuideTask

export interface GuidedTourProps {
  /** No outcome when the guide itself could not load. Leave the first-run preference untouched. */
  onFinish: (completed?: boolean) => void
}

export default function GuidedTour({ onFinish }: GuidedTourProps) {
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
        <div className="guide-instruction">
          <DialogTitle tabIndex={-1}><GuideTerms>{lesson.goal}</GuideTerms></DialogTitle>
          <DialogDescription className="text-balance"><GuideTerms>{lesson.instruction}</GuideTerms></DialogDescription>
        </div>
        <Suspense fallback={<span role="status">正在加载示例词库…</span>}>
          <Practice key={lesson.id} lesson={lesson} onResult={record}/>
        </Suspense>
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
