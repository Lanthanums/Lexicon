import '@fontsource-variable/geist/index.css'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import './workspace.css'
import { buttonVariants } from '@/components/ui/button-variants'
import { initializeAppearance } from '@/platform/preferences'

import { startup } from '@/platform/startup'
import type { LibraryBootstrap, ProtectedLibrary } from '@/platform/librarySnapshots'

startup('modules')
const disposeAppearance = initializeAppearance()
import.meta.hot?.dispose(disposeAppearance)

async function restoreLibrary() {
  const { librarySnapshots } = await import('@/platform/librarySnapshots')
  startup('read')
  const bootstrap = await librarySnapshots.load(() => startup('loaded'))
  startup('decoded')
  return bootstrap
}

async function reviewOriginals(library: ProtectedLibrary) {
  const { default: ReadOnlyLibrary } = await import('@/sections/ReadOnlyLibrary')
  return new Promise<LibraryBootstrap>(resolve => {
    root.render(<StrictMode><ReadOnlyLibrary library={library} onContinue={resolve} /></StrictMode>)
  })
}

async function boot() {
  // Fetch the shell and session code while reading the profile. Do not wait
  // for animation frames, which Windows may withhold until the compositor is ready.
  const ready = Promise.all([import('./App'), import('@/store/openLibrary'), restoreLibrary()])
  startup('shell')
  const [{ default: App }, { openLibrary }, bootstrap] = await ready
  const library = openLibrary(bootstrap.readIssue ? await reviewOriginals(bootstrap) : bootstrap)
  startup('app')
  return (
    <StrictMode>
      <App library={library} />
    </StrictMode>
  )
}

// The failure screen never mounts a writable provider or assumes the library is empty.
const root = createRoot(document.getElementById('root')!)
void boot().then(
  workspace => root.render(workspace),
  () => {
    startup('failed')
    root.render(
      <main className="shell pt-12">
        <div role="alert" className="mb-5 space-y-2">
          <h1 className="text-xl font-semibold">无法打开学习空间</h1>
          <p className="text-sm text-muted-foreground">请重新加载。如果问题仍然存在，请检查应用文件或网络连接。</p>
        </div>
        <button type="button" className={buttonVariants()} onClick={() => window.location.reload()}>
          重新加载
        </button>
      </main>,
    )
  },
)
