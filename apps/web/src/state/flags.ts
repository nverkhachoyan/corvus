import { create } from 'zustand'

/**
 * The block open in the fix view: set by a flag row in the Reader, read by the sheet
 * the section page renders.
 */
type FixState = {
  block: string | null
  open: (block: string) => void
  close: () => void
}

export const useFixStore = create<FixState>((set) => ({
  block: null,
  open: (block) => set({ block }),
  close: () => set({ block: null }),
}))
