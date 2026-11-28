import '../styles.css'
import { afterEach, beforeEach } from 'vitest'
import { resetLayoutStore } from '../state/layout.ts'
import { resetRouteState } from '../state/route.ts'

beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  window.location.hash = ''
  resetRouteState()
  resetLayoutStore()
  delete document.documentElement.dataset.theme
})

afterEach(() => {
  window.location.hash = ''
  resetRouteState()
  resetLayoutStore()
})
