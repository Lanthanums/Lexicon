import { useSyncExternalStore } from 'react'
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

export default function App({ bootstrap }: { bootstrap: LibraryBootstrap }) {
  const showWorkspace = useSyncExternalStore(observeHistory, isWorkspace)
  return (
    <LibraryProvider initialState={bootstrap.state} snapshotAt={bootstrap.snapshotAt}
      preserveUnreadable={bootstrap.preserveUnreadable} warnUnreadable={bootstrap.warnUnreadable}>
      {showWorkspace && <Home />}
      <HintLayer />
      <Toaster />
    </LibraryProvider>
  )
}
