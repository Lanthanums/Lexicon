import { lazy, Suspense, useLayoutEffect, useRef, useState } from 'react'
import { CalendarDays, LibraryBig, Settings2, SquareCheckBig } from '@/components/ui/icons'
import { LibraryProvider } from '@/store/library'
import { DialogBackgroundFocusContext } from '@/components/ui/dialogInteraction'
import { useReducedMotion } from '@/hooks/useReducedMotion'
import QuickMenu from '@/sections/QuickMenu'
import LearningNotice from '@/sections/LearningNotice'
import { createEntrySession, EntrySessionContext } from '@/sections/entrySession'
import { APP_VERSION, APP_VERSION_LABEL } from '@/lib/version'
import Welcome from '@/sections/Welcome'
import {createGuideLibrary,GuidedTourContext,markTourDone,tourDone,type GuideTask} from '@/sections/tutorial'

const logo = new URL('../../assets/icon.svg', import.meta.url).href
const GuidedTour = lazy(() => import('@/sections/GuidedTour'))
const Management = lazy(() => import('@/sections/Management'))
const Quiz = lazy(() => import('@/sections/Quiz'))
const Settings = lazy(() => import('@/sections/Settings'))
const TABS = [
  { id: 'today', label: '今日学习', icon: CalendarDays },
  { id: 'manage', label: '录入与管理词汇', icon: LibraryBig },
  { id: 'quiz', label: '综合抽查', icon: SquareCheckBig },
  { id: 'settings', label: '设置与备份', icon: Settings2 },
] as const
type TabId = (typeof TABS)[number]['id']

function Navigation({ tab, onSelect }: { tab: TabId; onSelect: (id: TabId) => void }) {
  const marker = useRef<HTMLSpanElement>(null)
  const previous = useRef<HTMLElement | null>(null)
  const reduced = useReducedMotion()
  useLayoutEffect(() => {
    const line = marker.current
    const from = previous.current
    if (!line || !line.parentElement) return
    const to = line.parentElement
    previous.current = to
    if (reduced || !from || from === to) return
    // Measure only the two nav buttons. The marker remains anchored to the
    // selected button when the window resizes or labels change width.
    const distance = from.offsetLeft - to.offsetLeft + (from.offsetWidth - to.offsetWidth) / 2
    const slide = line.animate([{ transform: `translateX(${distance}px)` }, { transform: 'none' }],
      { duration: 230, easing: 'cubic-bezier(.22,.8,.28,1)' })
    return () => slide.cancel()
  }, [tab, reduced])

  return <nav aria-label="主导航">
    {TABS.map(t => <button key={t.id} data-guide={`nav-${t.id}`} onClick={() => onSelect(t.id)}
      title={t.label} aria-label={t.label} aria-current={tab === t.id ? 'page' : undefined}>
      <t.icon /><span className="nav-label">{({today:'今日学习',manage:'词库',quiz:'综合抽查',settings:'设置'})[t.id]}</span>
      {tab === t.id && <span aria-hidden="true" ref={marker} className="nav-marker" />}
    </button>)}
  </nav>
}

export default function Home() {
  useLayoutEffect(() => {
    const root = document.documentElement
    function update() {
      const compact = root.hasAttribute('data-compact')
      if (!compact && window.scrollY > 72) root.setAttribute('data-compact', '')
      else if (compact && window.scrollY < 24) root.removeAttribute('data-compact')
    }
    update()
    window.addEventListener('scroll', update, {passive:true})
    return () => {
      window.removeEventListener('scroll', update)
      root.removeAttribute('data-compact')
    }
  }, [])
  const [tab, setTab] = useState<TabId>('today')
  const [visited, setVisited] = useState<Set<TabId>>(new Set(['today']))
  const [locateRequest, setLocateRequest] = useState<{ id: string } | null>(null)
  const [autoStartKey, setAutoStartKey] = useState(0)
  const [tourOpen, setTourOpen] = useState(() => !tourDone())
  const [guideTask, setGuideTask] = useState<GuideTask>('overview')
  const [guideLibrary] = useState(createGuideLibrary)
  const [entrySession] = useState(createEntrySession)
  const [guideEntrySession] = useState(createEntrySession)
  const [destination, setDestination] = useState<{ id: string } | null>(null)
  function navigate(id: TabId) { setVisited(prev => prev.has(id) ? prev : new Set([...prev, id])); setTab(id); if(id!==tab)window.scrollTo({top:0,behavior:'instant'}) }
  function startQuiz() { setAutoStartKey(Date.now()); navigate('quiz') }
  function locate(id: string) { setLocateRequest({ id }); navigate('manage') }
  return (
    <EntrySessionContext.Provider value={entrySession}>
    <GuidedTourContext.Provider value={tourOpen}><DialogBackgroundFocusContext.Provider value={tourOpen}><div className="min-h-svh">
      <header className="masthead">
        <div className="shell topbar">
          <h1 title={APP_VERSION_LABEL} data-app-version={APP_VERSION}><img className="brand-icon" src={logo} alt=""/><span className="nav-label">Lexicon</span></h1>
          <Navigation tab={tab} onSelect={id => {setDestination(null); navigate(id)}} />
          <QuickMenu onSettings={id => {setDestination({id});navigate('settings')}}
            onGuide={() => {setGuideTask('overview'); setTourOpen(true)}} />
        </div>
      </header>
      <main className="shell workspace">
        <Suspense fallback={<div role="status" className="rounded-2xl border p-10 text-sm text-muted-foreground">正在打开学习空间…</div>}>
          {visited.has('today') && <section data-page hidden={tab !== 'today'} aria-label="今日学习内容">
            <Welcome active={tab === 'today'} onStartQuiz={startQuiz} onLocateGroup={locate} />
          </section>}
          {visited.has('manage') && (
            <section data-page hidden={tab !== 'manage'}>
              {tourOpen ? (
                <LibraryProvider initialState={guideLibrary} persist={false}>
                  <EntrySessionContext.Provider value={guideEntrySession}>
                    <div className="guide-practice">
                      <p className="mb-4 rounded-xl border bg-primary/5 px-4 py-3 text-xs text-primary">教学练习 · 使用临时示例，退出后回到你的词库</p>
                      <Management active={tab === 'manage'} guideTask={guideTask} />
                    </div>
                  </EntrySessionContext.Provider>
                </LibraryProvider>
              ) : <Management active={tab === 'manage'} locateRequest={locateRequest} />}
            </section>
          )}
          {visited.has('quiz') && <section data-page hidden={tab !== 'quiz'}><Quiz autoStartKey={autoStartKey} /></section>}
          {tab === 'settings' && <div data-page><Settings destination={destination} onReplayTour={() => { setGuideTask('overview'); setTourOpen(true) }} /></div>}
        </Suspense>
      </main>
      <LearningNotice onOpenSettings={() => {setDestination({id:'shape-settings-title'});navigate('settings')}} />
      {tourOpen && <Suspense fallback={null}><GuidedTour onStepChange={setGuideTask} navigate={navigate} open={tourOpen} onFinish={(completed) => { markTourDone(completed); guideEntrySession.clearNotice(); setTourOpen(false); navigate('today') }} /></Suspense>}
    </div></DialogBackgroundFocusContext.Provider></GuidedTourContext.Provider>
    </EntrySessionContext.Provider>
  )
}
