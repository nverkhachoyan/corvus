import { create } from 'zustand'
import { isPanelDrawerViewport, isRailDrawerViewport } from '../app/breakpoints.ts'
import type { PanelTab } from '../features/library/SidePanel.tsx'
import { readStored, writeStored } from '../lib/storage.ts'

export const PANEL_STORAGE_KEY = 'corvus.panel'
export const RAIL_STORAGE_KEY = 'corvus.rail'
export const RAIL_WIDTH_STORAGE_KEY = 'corvus.railWidth'
export const PANEL_WIDTH_STORAGE_KEY = 'corvus.panelWidth'

export const RAIL_DEFAULT_WIDTH = 248
export const RAIL_MIN_WIDTH = 200
export const RAIL_MAX_WIDTH = 380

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
    panelTab: 'library' as PanelTab,
    fileRef: null as string | null,
    fileViewRef: null as string | null,
    railWidth: readClampedWidth(
      RAIL_WIDTH_STORAGE_KEY,
      RAIL_DEFAULT_WIDTH,
      RAIL_MIN_WIDTH,
      RAIL_MAX_WIDTH,
    ),
    panelWidth: readClampedWidth(
      PANEL_WIDTH_STORAGE_KEY,
      PANEL_DEFAULT_WIDTH,
      PANEL_MIN_WIDTH,
      PANEL_MAX_WIDTH,
    ),
    preserveNextFileRef: false,
  }
}

export type LayoutState = ReturnType<typeof readInitialLayout> & {
  hydrate: () => void
  collapseRail: (collapsed: boolean, restoreFocus?: boolean) => void
  openRail: () => void
  closeRail: (restoreFocus?: boolean) => void
  toggleRail: (restoreFocus?: boolean) => void
  showPanel: (open: boolean, restoreFocus?: boolean) => void
  setPanelTab: (tab: PanelTab) => void
  openRef: (ref: string) => void
  closeFile: () => void
  setFileViewRef: (ref: string | null) => void
  preserveFileOnNextRoute: () => void
  onRouteChange: () => void
  syncPanelDrawerMode: (drawerMode: boolean) => void
  syncRailDrawerMode: (railDrawerMode: boolean) => void
  setRailWidth: (width: number, persist?: boolean) => void
  setPanelWidth: (width: number, persist?: boolean) => void
}

export const useLayoutStore = create<LayoutState>()((set, get) => ({
  ...readInitialLayout(),

  hydrate: () => set(readInitialLayout()),

  collapseRail: (collapsed, restoreFocus = false) => {
    set({ railCollapsed: collapsed })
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
    set({ railOpen: false })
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
      state.collapseRail(!state.railCollapsed, restoreFocus)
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

  setPanelTab: (tab) => set({ panelTab: tab }),

  openRef: (ref) => {
    const railDrawerMode = isRailDrawerViewport()
    set((state) => ({
      fileRef: ref,
      panelTab: 'file',
      panelOpen: true,
      railOpen: railDrawerMode ? false : state.railOpen,
    }))
  },

  closeFile: () => set({ fileRef: null, fileViewRef: null, panelTab: 'library' }),

  setFileViewRef: (ref) => set({ fileViewRef: ref }),

  preserveFileOnNextRoute: () => set({ preserveNextFileRef: true }),

  onRouteChange: () => {
    if (get().preserveNextFileRef) {
      set({ preserveNextFileRef: false })
      return
    }
    const drawerMode = isPanelDrawerViewport()
    set((state) => ({
      fileRef: null,
      fileViewRef: null,
      panelTab: 'library',
      panelOpen: drawerMode ? false : state.panelOpen,
      railOpen: false,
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

  setPanelWidth: (width, persist = false) => {
    set({ panelWidth: width })
    if (persist) writeStored(PANEL_WIDTH_STORAGE_KEY, String(width))
  },
}))

export function resetLayoutStore(): void {
  focusTargets.clear()
  useLayoutStore.setState(readInitialLayout())
}
