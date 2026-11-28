import '../styles.css'
import { afterEach, beforeEach } from 'vitest'
import { resetConfirmStore } from '../state/confirm.ts'
import { resetDialogsStore } from '../state/dialogs.ts'
import { resetDraftStore } from '../state/draft.ts'
import { resetLayoutStore } from '../state/layout.ts'
import { resetRouteState } from '../state/route.ts'

beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  window.location.hash = ''
  resetRouteState()
  resetLayoutStore()
  resetDialogsStore()
  resetConfirmStore()
  resetDraftStore()
  delete document.documentElement.dataset.theme
})

afterEach(() => {
  window.location.hash = ''
  resetRouteState()
  resetLayoutStore()
  resetDialogsStore()
  resetConfirmStore()
  resetDraftStore()
})
