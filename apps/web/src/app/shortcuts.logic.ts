export type EscapeState = {
  inDialog: boolean
  panelVisible: boolean
  panelDrawerMode: boolean
  railDrawerMode: boolean
  railOpen: boolean
  /** A file is open in the rail (ADR-0007). */
  fileOpen: boolean
}

export type EscapeAction = 'none' | 'close-panel-drawer' | 'close-rail-drawer' | 'close-file'

/**
 * Decides what pressing Escape should close, in priority order:
 * dialogs handle Escape themselves -> panel drawer -> rail drawer -> file open in the docked rail.
 */
export function escapeAction(state: EscapeState): EscapeAction {
  if (state.inDialog) return 'none'
  if (state.panelVisible && state.panelDrawerMode) return 'close-panel-drawer'
  if (state.railDrawerMode && state.railOpen) return 'close-rail-drawer'
  if (state.fileOpen) return 'close-file'
  return 'none'
}
