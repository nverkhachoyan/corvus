import '@fontsource/inter/400.css'
import '@fontsource/inter/500.css'
import '@fontsource/inter/600.css'
import '@fontsource/jetbrains-mono/400.css'
import '@fontsource/jetbrains-mono/500.css'
import './styles/globals.css'
import './styles/tokens.css'
import './styles/base.css'
import './styles/primitives.css'
import './styles/markdown.css'
import './styles/syntax.css'

import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './app/App.tsx'
import { reloadForStaleBuild } from './app/staleBuild.logic.ts'

function sessionStore(): Storage | null {
  try {
    return window.sessionStorage
  } catch {
    return null
  }
}

window.addEventListener('vite:preloadError', (event) => {
  const reloaded = reloadForStaleBuild({
    storage: sessionStore(),
    now: Date.now,
    reload: () => window.location.reload(),
  })
  // Vite rethrows unless the event is cancelled; keep the error when the page isn't reloading.
  if (reloaded) event.preventDefault()
})

const rootEl = document.getElementById('root')
if (!rootEl) {
  throw new Error('Root element #root not found')
}

createRoot(rootEl).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
