import { Routes, Route } from 'react-router'
import { LibraryProvider } from '@/store/library'
import { HintLayer } from '@/components/ui/HintLayer'
import '@/components/ui/surfaces.css'
import { Toaster } from '@/components/ui/sonner'
import Home from './pages/Home'
import type { LibraryBootstrap } from '@/platform/librarySnapshots'

export default function App({ bootstrap }: { bootstrap: LibraryBootstrap }) {
  return (
    <LibraryProvider initialState={bootstrap.state} snapshotAt={bootstrap.snapshotAt}
      preserveUnreadable={bootstrap.preserveUnreadable} warnUnreadable={bootstrap.warnUnreadable}>
      <Routes>
        <Route path="/" element={<Home />} />
      </Routes>
      <HintLayer />
      <Toaster />
    </LibraryProvider>
  )
}
