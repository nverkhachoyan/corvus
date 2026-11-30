import { create } from 'zustand'

/**
 * Which asides are open (ADR-0013). Asides start collapsed; one opened stays open while you move
 * between sections, and a reload closes them all again.
 */
type AsidesState = {
  open: ReadonlySet<string>
  toggle: (id: string) => void
}

export const useAsidesStore = create<AsidesState>((set) => ({
  open: new Set(),
  toggle: (id) =>
    set(({ open }) => {
      const next = new Set(open)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return { open: next }
    }),
}))
