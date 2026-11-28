/** Below this width the panel overlays the main view as a drawer. Matches shell CSS. */
export const PANEL_DRAWER_QUERY = '(max-width: 1100px)'

/** Below this width the left rail overlays the main view as a drawer. Matches shell CSS. */
export const RAIL_DRAWER_QUERY = '(max-width: 820px)'

export function isPanelDrawerViewport(): boolean {
  return typeof window !== 'undefined' && window.matchMedia(PANEL_DRAWER_QUERY).matches
}

export function isRailDrawerViewport(): boolean {
  return typeof window !== 'undefined' && window.matchMedia(RAIL_DRAWER_QUERY).matches
}
