import type { RegenerateTarget } from '@corvus/client/artifacts'
import type { ArtifactKind } from '@corvus/shared/artifacts'
import { create } from 'zustand'
import type { GenerateTool } from '../features/library/GenerateDialog.tsx'
import type { PinTarget } from '../features/reader/pin.logic.ts'

type DialogsState = {
  paletteOpen: boolean
  shortcutsOpen: boolean
  generateTool: GenerateTool | null
  podcastTopic: string | null
  browseRef: string | null
  addSourceOpen: boolean
  settingsOpen: boolean
  /** An answer or explorer being pinned onto a book. */
  pinTarget: PinTarget | null
  setPaletteOpen: (open: boolean) => void
  togglePalette: () => void
  setShortcutsOpen: (open: boolean) => void
  toggleShortcuts: () => void
  openGenerate: (kind: ArtifactKind, topic?: string, replaces?: RegenerateTarget) => void
  closeGenerate: () => void
  openPodcast: (topic?: string) => void
  closePodcast: () => void
  openFileBrowser: (ref: string) => void
  closeFileBrowser: () => void
  setAddSourceOpen: (open: boolean) => void
  setSettingsOpen: (open: boolean) => void
  openPin: (target: PinTarget) => void
  closePin: () => void
}

const INITIAL_STATE = {
  paletteOpen: false,
  shortcutsOpen: false,
  generateTool: null as GenerateTool | null,
  podcastTopic: null as string | null,
  browseRef: null as string | null,
  addSourceOpen: false,
  settingsOpen: false,
  pinTarget: null as PinTarget | null,
}

export const useDialogsStore = create<DialogsState>()((set) => ({
  ...INITIAL_STATE,
  setPaletteOpen: (open) => set({ paletteOpen: open }),
  togglePalette: () => set((s) => ({ paletteOpen: !s.paletteOpen })),
  setShortcutsOpen: (open) => set({ shortcutsOpen: open }),
  toggleShortcuts: () => set((s) => ({ shortcutsOpen: !s.shortcutsOpen })),
  openGenerate: (kind, topic = '', replaces) =>
    set({ generateTool: replaces ? { kind, topic, replaces } : { kind, topic } }),
  closeGenerate: () => set({ generateTool: null }),
  openPodcast: (topic = '') => set({ podcastTopic: topic }),
  closePodcast: () => set({ podcastTopic: null }),
  openFileBrowser: (ref) => set({ browseRef: ref }),
  closeFileBrowser: () => set({ browseRef: null }),
  setAddSourceOpen: (open) => set({ addSourceOpen: open }),
  setSettingsOpen: (open) => set({ settingsOpen: open }),
  openPin: (target) => set({ pinTarget: target }),
  closePin: () => set({ pinTarget: null }),
}))

export function resetDialogsStore(): void {
  useDialogsStore.setState(INITIAL_STATE)
}
