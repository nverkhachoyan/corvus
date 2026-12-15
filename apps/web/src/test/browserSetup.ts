import '../styles/globals.css'
import '../styles/tokens.css'
import '../styles/base.css'
import '../styles/primitives.css'
import '../styles/markdown.css'
import '../styles/syntax.css'
import { afterEach, beforeEach } from 'vitest'
import { resetFrozenAtLoad } from '../features/explorer/frozenExplorers.ts'
import { resetChatDraftsStore } from '../state/chatDrafts.ts'
import { resetCompanionStore } from '../state/companion.ts'
import { resetConfirmStore } from '../state/confirm.ts'
import { resetDialogsStore } from '../state/dialogs.ts'
import { resetDraftStore } from '../state/draft.ts'
import { resetLayoutStore } from '../state/layout.ts'
import { resetNoteDraftsStore } from '../state/noteDrafts.ts'
import { resetReadingStore } from '../state/reading.ts'
import { resetRouteState } from '../state/route.ts'
import { guardConsole } from './consoleGuard.ts'
import { takeFakeApiRouteProblems } from './fakeApi.ts'

// The app fills #root, which base.css sizes to the viewport. Tests render into a plain container,
// so give it the same height or layouts that measure themselves (the rail) see an unbounded parent.
const fill = document.createElement('style')
fill.textContent = 'body > div { height: 100%; }'
document.head.append(fill)

beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  // Tests start inside the default notebook; home page tests navigate to `#/` themselves.
  window.location.hash = '#/n/default/chat'
  resetRouteState()
  resetLayoutStore()
  resetReadingStore()
  resetDialogsStore()
  resetConfirmStore()
  resetDraftStore()
  resetNoteDraftsStore()
  resetChatDraftsStore()
  resetCompanionStore()
  resetFrozenAtLoad()
  delete document.documentElement.dataset.theme
})

let consoleGuard: ReturnType<typeof guardConsole> | null = null

beforeEach(() => {
  consoleGuard = guardConsole()
})

afterEach(() => {
  const messages = consoleGuard?.stop() ?? []
  consoleGuard = null
  if (messages.length > 0) {
    throw new Error(
      `The test logged errors or warnings; fix them, or mock the console method in a test that expects one:\n${messages.join('\n')}`,
    )
  }
})

afterEach(() => {
  const problems = [...new Set(takeFakeApiRouteProblems())]
  if (problems.length > 0) {
    throw new Error(`API requests that don't match the server:\n${problems.join('\n')}`)
  }
})

afterEach(() => {
  window.location.hash = ''
  resetRouteState()
  resetLayoutStore()
  resetReadingStore()
  resetDialogsStore()
  resetConfirmStore()
  resetDraftStore()
  resetNoteDraftsStore()
  resetChatDraftsStore()
  resetCompanionStore()
})
