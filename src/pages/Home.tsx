import { Suspense, useLayoutEffect, useRef, useState } from 'react'
import { lazySection } from '@/components/ui/lazySection'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import type { GuidedTourProps } from '@/sections/GuidedTour'
import { BookOpen } from '@/components/ui/icons'
import { useReducedMotion } from '@/hooks/useReducedMotion'
import QuickMenu from '@/sections/QuickMenu'
import LearningNotice from '@/sections/LearningNotice'
import { createEntrySession, EntrySessionContext } from '@/sections/entrySession'
import { APP_VERSION, APP_VERSION_LABEL } from '@/lib/version'
import Welcome from '@/sections/Welcome'
import { markTourDone, tourDone } from '@/platform/preferences'
import { SETTINGS, TABS, type SettingsSection, type TabId, type WordJump } from '@/sections/navigation'

function UnavailablePage() {
  return (
    <div className="space-y-2 py-10" role="alert">
      <h2 className="text-lg font-semibold">此页面暂时无法加载</h2>
      <p className="text-sm text-muted-foreground">其他页面仍可使用。请先保存修改，再重新打开应用。</p>
    </div>
  )
}

function UnavailableTour({ onFinish }: GuidedTourProps) {
  return (
    <Dialog open onOpenChange={open => { if (!open) onFinish() }}>
      <DialogContent className="rounded-2xl">
        <DialogTitle className="pr-10" role="alert">互动教学暂时无法加载</DialogTitle>
        <DialogDescription>请保存修改后重新打开应用，再试一次。</DialogDescription>
      </DialogContent>
    </Dialog>
  )
}

const GuidedTour = lazySection(() => import('@/sections/GuidedTour'), UnavailableTour)
const Management = lazySection(() => import('@/sections/Management'), UnavailablePage)
const Quiz = lazySection(() => import('@/sections/Quiz'), UnavailablePage)
const Settings = lazySection(() => import('@/sections/Settings'), UnavailablePage)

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
    const slide = line.animate([{ transform: `translateX(${distance}px)` }, { transform: 'none' }], {
      duration: 230,
      easing: 'cubic-bezier(.22,.8,.28,1)',
    })
    return () => slide.cancel()
  }, [tab, reduced])

  return (
    <nav aria-label="主导航">
      {TABS.map((t) => {
        const label = 'label' in t ? t.label : t.caption
        return (
          <button
            key={t.id}
            data-guide={`nav-${t.id}`}
            onClick={() => onSelect(t.id)}
            data-hint={label}
            aria-label={label}
            aria-current={tab === t.id ? 'page' : undefined}
          >
            <t.icon />
            <span className="nav-label">{t.caption}</span>
            {tab === t.id && <span aria-hidden="true" ref={marker} className="nav-marker" />}
          </button>
        )
      })}
    </nav>
  )
}

// A shortcut belongs to the visit that requested it. Selecting a tab directly carries no pending action.
type Destination =
  | { tab: 'today' }
  | { tab: 'manage'; locate?: WordJump }
  | { tab: 'settings'; section?: SettingsSection }
  | { tab: 'quiz'; start?: true }

export default function Home() {
  useLayoutEffect(() => {
    const root = document.documentElement
    function update() {
      const compact = root.hasAttribute('data-compact')
      if (!compact && window.scrollY > 72) root.setAttribute('data-compact', '')
      else if (compact && window.scrollY < 24) root.removeAttribute('data-compact')
    }
    update()
    window.addEventListener('scroll', update, { passive: true })
    return () => {
      window.removeEventListener('scroll', update)
      root.removeAttribute('data-compact')
    }
  }, [])
  const [destination, setDestination] = useState<Destination>({ tab: 'today' })
  const { tab } = destination
  const [visited, setVisited] = useState<ReadonlySet<TabId>>(() => new Set(['today']))
  const [tourOpen, setTourOpen] = useState(() => !tourDone())
  const [entrySession] = useState(createEntrySession)
  function navigate(next: Destination) {
    setVisited((current) => (current.has(next.tab) ? current : new Set([...current, next.tab])))
    setDestination(next)
    if (next.tab !== tab) window.scrollTo({ top: 0, behavior: 'instant' })
  }
  function openSettings(section: SettingsSection) {
    // Repeating the same shortcut must request focus again.
    navigate({ tab: 'settings', section: { ...section } })
  }
  return (
    <EntrySessionContext.Provider value={entrySession}>
      <div className="min-h-svh">
        <header className="masthead">
          <div className="shell topbar">
            <h1 data-hint={APP_VERSION_LABEL} data-app-version={APP_VERSION}>
              <BookOpen className="brand-icon" />
              <span className="nav-label">Lexicon</span>
            </h1>
            <Navigation tab={tab} onSelect={(tab) => navigate({ tab })} />
            <QuickMenu onSettings={openSettings} onGuide={() => setTourOpen(true)} />
          </div>
        </header>
        <LearningNotice onOpenSettings={() => openSettings(SETTINGS.shape)} />
        <main className="shell workspace">
          <Suspense
            fallback={
              <div role="status" className="p-10 text-sm text-muted-foreground">
                正在打开学习空间…
              </div>
            }
          >
            <section data-page hidden={tab !== 'today'} aria-label="今日学习内容">
              <Welcome
                active={tab === 'today'}
                onStartQuiz={() => navigate({ tab: 'quiz', start: true })}
                onLocateWord={(locate) => navigate({ tab: 'manage', locate })}
              />
            </section>
            {visited.has('manage') && (
              <section data-page hidden={tab !== 'manage'}>
                <Management
                  active={tab === 'manage'}
                  locateRequest={tab === 'manage' ? destination.locate : undefined}
                />
              </section>
            )}
            {visited.has('quiz') && (
              <section data-page hidden={tab !== 'quiz'}>
                <Quiz active={tab === 'quiz'} autoStart={tab === 'quiz' && !!destination.start} />
              </section>
            )}
            {tab === 'settings' && (
              <div data-page>
                <Settings destination={destination.section} onReplayTour={() => setTourOpen(true)} />
              </div>
            )}
          </Suspense>
        </main>
        {tourOpen && (
          <Suspense fallback={null}>
            <GuidedTour
              onFinish={(completed) => {
                if (completed !== undefined) markTourDone(completed)
                setTourOpen(false)
              }}
            />
          </Suspense>
        )}
      </div>
    </EntrySessionContext.Provider>
  )
}
