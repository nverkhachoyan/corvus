import { useEffect, useRef } from 'react'
import { useLayoutStore } from '../state/layout.ts'
import { getRoute, navigate } from '../state/route.ts'
import { isPanelDrawerViewport, isRailDrawerViewport } from './breakpoints.ts'
import { escapeAction } from './shortcuts.logic.ts'

type ShortcutCallbacks = {
  togglePalette: () => void
  toggleShortcuts: () => void
}

/**
 * Registers one global keydown listener for workbench shortcuts and Escape priority,
 * reading route and layout stores at event time.
 */
export function useShortcuts(callbacks: ShortcutCallbacks): void {
  const callbacksRef = useRef(callbacks)
  callbacksRef.current = callbacks

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return

      if (event.key === 'Escape') {
        const layout = useLayoutStore.getState()
        const panelAvailable = getRoute().view !== 'sources'
        const inDialog =
          event.target instanceof Element &&
          event.target.closest('dialog, [role="dialog"], [role="alertdialog"]') !== null
        const action = escapeAction({
          inDialog,
          panelVisible: panelAvailable && layout.panelOpen,
          panelDrawerMode: isPanelDrawerViewport(),
          railDrawerMode: isRailDrawerViewport(),
          railOpen: layout.railOpen,
          panelTab: layout.panelTab,
          fileOpen: layout.fileRef !== null,
        })
        if (action === 'close-panel-drawer') layout.showPanel(false, true)
        else if (action === 'close-rail-drawer') layout.closeRail(true)
        else if (action === 'close-file') layout.closeFile()
        return
      }

      const key = event.key.toLowerCase()
      if ((event.metaKey || event.ctrlKey) && key === 'k') {
        event.preventDefault()
        callbacksRef.current.togglePalette()
        return
      }

      if ((event.metaKey || event.ctrlKey) && !event.shiftKey && !event.altKey && key === 'b') {
        event.preventDefault()
        useLayoutStore.getState().toggleRail()
        return
      }

      if ((event.metaKey || event.ctrlKey) && event.key === '\\') {
        if (getRoute().view !== 'sources') {
          event.preventDefault()
          const layout = useLayoutStore.getState()
          layout.showPanel(!layout.panelOpen)
        }
        return
      }

      if (event.altKey && !event.metaKey && !event.ctrlKey && key === 'n') {
        event.preventDefault()
        navigate({ view: 'chat', threadId: null })
        useLayoutStore.getState().closeRail()
        return
      }

      if (event.key === '?' && !event.metaKey && !event.ctrlKey && !event.altKey) {
        const target = event.target
        if (
          target instanceof HTMLElement &&
          target.closest(
            'input, textarea, select, [contenteditable], dialog, [role="dialog"], [role="alertdialog"]',
          )
        ) {
          return
        }
        event.preventDefault()
        callbacksRef.current.toggleShortcuts()
      }
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])
}
