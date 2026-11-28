import type { PanelTab } from '../features/library/SidePanel.tsx'

export type EscapeState = {
  inDialog: boolean
  panelVisible: boolean
  panelDrawerMode: boolean
  railDrawerMode: boolean
  railOpen: boolean
  panelTab: PanelTab
  fileOpen: boolean
}

export type EscapeAction = 'none' | 'close-panel-drawer' | 'close-rail-drawer' | 'close-file'

/**
 * Decides what pressing Escape should close, in priority order:
 * dialogs handle Escape themselves -> panel drawer -> rail drawer -> open file.
 */
export function escapeAction(state: EscapeState): EscapeAction {
  if (state.inDialog) return 'none'
  if (state.panelVisible && state.panelDrawerMode) return 'close-panel-drawer'
  if (state.railDrawerMode && state.railOpen) return 'close-rail-drawer'
  if (state.panelVisible && state.panelTab === 'file' && state.fileOpen) return 'close-file'
  return 'none'
}
