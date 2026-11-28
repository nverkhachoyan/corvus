import '../styles.css'
import { afterEach, beforeEach } from 'vitest'

beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  window.location.hash = ''
  delete document.documentElement.dataset.theme
})

afterEach(() => {
  window.location.hash = ''
})
