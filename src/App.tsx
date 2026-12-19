import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react'
import { LearningTime } from '@/hooks/useLearningTime'
import { LibraryProvider } from '@/store/library'
import { HintLayer } from '@/components/ui/HintLayer'
import '@/components/ui/surfaces.css'
import { Toaster } from '@/components/ui/sonner'
import Home from './pages/Home'
import type { LibraryBootstrap } from '@/platform/librarySnapshots'

// The only workspace address is the root. Tabs never add browser history entries.
function isWorkspace() {
  return /^\/*$/.test(window.location.pathname)
}

function observeHistory(changed: () => void) {
  window.addEventListener('popstate', changed)
  return () => window.removeEventListener('popstate', changed)
}

// Keep the mounted views on the same local day without rerendering unrelated controls.
function WorkspaceClock({ children }: { children: ReactNode }) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const refresh = () => setNow(Date.now())
    const timer = window.setInterval(refresh, 30_000)
    document.addEventListener('visibilitychange', refresh)
    window.addEventListener('focus', refresh)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', refresh)
      window.removeEventListener('focus', refresh)
    }
  }, [])
  return <LearningTime.Provider value={now}>{children}</LearningTime.Provider>
}

export default function App({ bootstrap }: { bootstrap: LibraryBootstrap }) {
  const showWorkspace = useSyncExternalStore(observeHistory, isWorkspace)
  return (
    <LibraryProvider initialState={bootstrap.state} snapshotAt={bootstrap.snapshotAt}
      preserveUnreadable={bootstrap.preserveUnreadable} warnUnreadable={bootstrap.warnUnreadable}>
      {showWorkspace && <WorkspaceClock><Home /></WorkspaceClock>}
      <HintLayer />
      <Toaster />
    </LibraryProvider>
  )
}
