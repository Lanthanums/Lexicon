import '@fontsource-variable/geist/index.css'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router'
import './index.css'
import './workspace.css'
import { initializeAppearance } from '@/platform/preferences'

import { startup } from '@/platform/startup'

startup('modules')
const disposeAppearance = initializeAppearance()
import.meta.hot?.dispose(disposeAppearance)

async function boot() {
  // Fetch the application while Chromium paints the themed, non-editable shell.
  // Never mount a writable provider until both recovery sources have been checked.
  const app = import('./App')
  const snapshots = import('@/platform/librarySnapshots')
  // The initial HTML shell is already mounted. Do not wait on rAF here:
  // Windows may withhold frames until the compositor has initialized.
  startup('shell')
  const { librarySnapshots } = await snapshots
  startup('read')
  const bootstrap = await librarySnapshots.load(() => startup('loaded'))
  startup('decoded')
  const { default: App } = await app
  startup('app')
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <BrowserRouter>
        <App bootstrap={bootstrap} />
      </BrowserRouter>
    </StrictMode>,
  )
}

void boot()
