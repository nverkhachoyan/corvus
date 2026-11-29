import type { ArtifactKind } from '@corvus/shared'
import { create } from 'zustand'
import type { GenerateTool } from '../features/library/GenerateDialog.tsx'

type DialogsState = {
  paletteOpen: boolean
  shortcutsOpen: boolean
  generateTool: GenerateTool | null
  browseRef: string | null
  addSourceOpen: boolean
  setPaletteOpen: (open: boolean) => void
  togglePalette: () => void
  setShortcutsOpen: (open: boolean) => void
  toggleShortcuts: () => void
  openGenerate: (kind: ArtifactKind, topic?: string) => void
  closeGenerate: () => void
  openFileBrowser: (ref: string) => void
  closeFileBrowser: () => void
  setAddSourceOpen: (open: boolean) => void
}

const INITIAL_STATE = {
  paletteOpen: false,
  shortcutsOpen: false,
  generateTool: null as GenerateTool | null,
  browseRef: null as string | null,
  addSourceOpen: false,
}

export const useDialogsStore = create<DialogsState>()((set) => ({
  ...INITIAL_STATE,
  setPaletteOpen: (open) => set({ paletteOpen: open }),
  togglePalette: () => set((s) => ({ paletteOpen: !s.paletteOpen })),
  setShortcutsOpen: (open) => set({ shortcutsOpen: open }),
  toggleShortcuts: () => set((s) => ({ shortcutsOpen: !s.shortcutsOpen })),
  openGenerate: (kind, topic = '') => set({ generateTool: { kind, topic } }),
  closeGenerate: () => set({ generateTool: null }),
  openFileBrowser: (ref) => set({ browseRef: ref }),
  closeFileBrowser: () => set({ browseRef: null }),
  setAddSourceOpen: (open) => set({ addSourceOpen: open }),
}))

export function resetDialogsStore(): void {
  useDialogsStore.setState(INITIAL_STATE)
}
