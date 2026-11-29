import { create } from 'zustand'
import { isPanelDrawerViewport, isRailDrawerViewport } from '../app/breakpoints.ts'
import { readStored, writeStored } from '../lib/storage.ts'

export const PANEL_STORAGE_KEY = 'corvus.panel'
export const RAIL_STORAGE_KEY = 'corvus.rail'
export const RAIL_WIDTH_STORAGE_KEY = 'corvus.railWidth'
export const PANEL_WIDTH_STORAGE_KEY = 'corvus.panelWidth'
export const FILE_WIDTH_STORAGE_KEY = 'corvus.fileWidth'

export const RAIL_DEFAULT_WIDTH = 248
export const RAIL_MIN_WIDTH = 200
export const RAIL_MAX_WIDTH = 380

/** The rail's width while it shows a file, which needs more room than the tree. */
export const FILE_DEFAULT_WIDTH = 520
export const FILE_MIN_WIDTH = 320
export const FILE_MAX_WIDTH = 900

export const PANEL_DEFAULT_WIDTH = 420
export const PANEL_MIN_WIDTH = 320
export const PANEL_MAX_WIDTH = 680

export type LayoutFocusTarget = 'railToggle' | 'railClose' | 'railHide' | 'panelToggle'

const focusTargets = new Map<LayoutFocusTarget, HTMLElement>()

export function registerLayoutFocusTarget(name: LayoutFocusTarget, el: HTMLElement | null): void {
  if (el) focusTargets.set(name, el)
  else focusTargets.delete(name)
}

function focusLater(name: LayoutFocusTarget): void {
  if (typeof window === 'undefined') return
  window.requestAnimationFrame(() => {
    focusTargets.get(name)?.focus()
  })
}

function readClampedWidth(key: string, fallback: number, min: number, max: number): number {
  const raw = readStored(key)
  if (!raw) return fallback
  const parsed = Number.parseInt(raw, 10)
  if (!Number.isFinite(parsed)) return fallback
  return Math.min(Math.max(parsed, min), max)
}

function readInitialLayout() {
  return {
    railCollapsed: readStored(RAIL_STORAGE_KEY) === 'collapsed',
    railOpen: false,
    panelOpen: !isPanelDrawerViewport() && readStored(PANEL_STORAGE_KEY) !== 'closed',
    fileRef: null as string | null,
    fileViewRef: null as string | null,
    railWidth: readClampedWidth(
      RAIL_WIDTH_STORAGE_KEY,
      RAIL_DEFAULT_WIDTH,
      RAIL_MIN_WIDTH,
      RAIL_MAX_WIDTH,
    ),
    fileWidth: readClampedWidth(
      FILE_WIDTH_STORAGE_KEY,
      FILE_DEFAULT_WIDTH,
      FILE_MIN_WIDTH,
      FILE_MAX_WIDTH,
    ),
    panelWidth: readClampedWidth(
      PANEL_WIDTH_STORAGE_KEY,
      PANEL_DEFAULT_WIDTH,
      PANEL_MIN_WIDTH,
      PANEL_MAX_WIDTH,
    ),
  }
}

export type LayoutState = ReturnType<typeof readInitialLayout> & {
  hydrate: () => void
  collapseRail: (collapsed: boolean, restoreFocus?: boolean) => void
  openRail: () => void
  closeRail: (restoreFocus?: boolean) => void
  toggleRail: (restoreFocus?: boolean) => void
  showPanel: (open: boolean, restoreFocus?: boolean) => void
  openRef: (ref: string) => void
  closeFile: () => void
  setFileViewRef: (ref: string | null) => void
  onRouteChange: () => void
  syncPanelDrawerMode: (drawerMode: boolean) => void
  syncRailDrawerMode: (railDrawerMode: boolean) => void
  setRailWidth: (width: number, persist?: boolean) => void
  setFileWidth: (width: number, persist?: boolean) => void
  setPanelWidth: (width: number, persist?: boolean) => void
}

export const useLayoutStore = create<LayoutState>()((set, get) => ({
  ...readInitialLayout(),

  hydrate: () => set(readInitialLayout()),

  collapseRail: (collapsed, restoreFocus = false) => {
    // A docked rail stays visible while it shows a file, so hiding it closes the file too.
    set(
      collapsed
        ? { railCollapsed: true, fileRef: null, fileViewRef: null }
        : { railCollapsed: false },
    )
    writeStored(RAIL_STORAGE_KEY, collapsed ? 'collapsed' : 'open')
    if (restoreFocus) {
      focusLater(collapsed ? 'railToggle' : 'railHide')
    }
  },

  openRail: () => {
    set((state) => ({
      railOpen: true,
      panelOpen: isPanelDrawerViewport() ? false : state.panelOpen,
    }))
    focusLater('railClose')
  },

  closeRail: (restoreFocus = false) => {
    // The drawer opens on the source tree each time, so closing it also closes its file.
    if (isRailDrawerViewport()) set({ railOpen: false, fileRef: null, fileViewRef: null })
    else set({ railOpen: false })
    if (restoreFocus) {
      focusLater('railToggle')
    }
  },

  toggleRail: (restoreFocus = false) => {
    const state = get()
    if (isRailDrawerViewport()) {
      if (state.railOpen) state.closeRail(true)
      else state.openRail()
    } else {
      const visible = !state.railCollapsed || state.fileRef !== null
      state.collapseRail(visible, restoreFocus)
    }
  },

  showPanel: (open, restoreFocus = false) => {
    const drawerMode = isPanelDrawerViewport()
    const railDrawerMode = isRailDrawerViewport()
    set((state) => ({
      panelOpen: open,
      railOpen: open && railDrawerMode ? false : state.railOpen,
    }))
    if (!drawerMode) {
      writeStored(PANEL_STORAGE_KEY, open ? 'open' : 'closed')
    }
    if (!open && drawerMode && restoreFocus) {
      focusLater('panelToggle')
    }
  },

  // Files open in the rail, beside the sources they come from (ADR-0007).
  openRef: (ref) => {
    const railDrawerMode = isRailDrawerViewport()
    set((state) => ({
      fileRef: ref,
      railOpen: railDrawerMode ? true : state.railOpen,
      panelOpen: railDrawerMode || isPanelDrawerViewport() ? false : state.panelOpen,
    }))
  },

  closeFile: () => set({ fileRef: null, fileViewRef: null }),

  setFileViewRef: (ref) => set({ fileViewRef: ref }),

  // An open file stays in the docked rail across views; drawers close on navigation.
  onRouteChange: () => {
    const drawerMode = isPanelDrawerViewport()
    const railDrawerMode = isRailDrawerViewport()
    set((state) => ({
      panelOpen: drawerMode ? false : state.panelOpen,
      railOpen: false,
      fileRef: railDrawerMode ? null : state.fileRef,
      fileViewRef: railDrawerMode ? null : state.fileViewRef,
    }))
  },

  syncPanelDrawerMode: (drawerMode) => {
    set({
      panelOpen: drawerMode ? false : readStored(PANEL_STORAGE_KEY) !== 'closed',
    })
  },

  syncRailDrawerMode: (railDrawerMode) => {
    if (!railDrawerMode) set({ railOpen: false })
  },

  setRailWidth: (width, persist = false) => {
    set({ railWidth: width })
    if (persist) writeStored(RAIL_WIDTH_STORAGE_KEY, String(width))
  },

  setFileWidth: (width, persist = false) => {
    set({ fileWidth: width })
    if (persist) writeStored(FILE_WIDTH_STORAGE_KEY, String(width))
  },

  setPanelWidth: (width, persist = false) => {
    set({ panelWidth: width })
    if (persist) writeStored(PANEL_WIDTH_STORAGE_KEY, String(width))
  },
}))

export function resetLayoutStore(): void {
  focusTargets.clear()
  useLayoutStore.setState(readInitialLayout())
}
