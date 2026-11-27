import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router'
import './index.css'
import App from './App.tsx'
import { initializeAppearance } from '@/lib/appearance'
import { librarySnapshots } from '@/platform/librarySnapshots'

initializeAppearance()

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
