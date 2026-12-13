import '@fontsource-variable/geist/index.css'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router'
import './index.css'
import './workspace.css'
import App from './App.tsx'
import { initializeAppearance } from '@/platform/appearance'
import { librarySnapshots } from '@/platform/librarySnapshots'

const disposeAppearance = initializeAppearance()
import.meta.hot?.dispose(disposeAppearance)

async function boot() {
  const bootstrap = await librarySnapshots.load()
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <BrowserRouter>
        <App bootstrap={bootstrap} />
      </BrowserRouter>
    </StrictMode>,
  )
}

void boot()
