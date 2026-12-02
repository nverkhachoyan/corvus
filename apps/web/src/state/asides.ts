import { create } from 'zustand'

/**
 * Which asides are open (ADR-0013). Asides start collapsed; one opened stays open while you move
 * between sections, and a reload closes them all again.
 */
type AsidesState = {
  open: ReadonlySet<string>
  toggle: (id: string) => void
  /** Opens one, e.g. an aside just pinned from chat. */
  show: (id: string) => void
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
  show: (id) => set(({ open }) => (open.has(id) ? {} : { open: new Set(open).add(id) })),
}))
