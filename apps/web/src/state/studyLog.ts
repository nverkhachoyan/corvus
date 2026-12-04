import { create } from 'zustand'
import { useCompanionStore } from './companion.ts'
import { useLayoutStore } from './layout.ts'

type StudyLogState = {
  /** The entry open in the editor, 'new' for one being added, or null. */
  editing: string | null
  edit: (id: string | null) => void
}

export const NEW_ENTRY = 'new'

export const useStudyLogStore = create<StudyLogState>()((set) => ({
  editing: null,
  edit: (editing) => set({ editing }),
}))

/** Shows the Study log tab in the side panel, optionally with one entry open to edit. */
export function openStudyLog(editId: string | null = null): void {
  useCompanionStore.getState().setTab('studyLog')
  useStudyLogStore.getState().edit(editId)
  useLayoutStore.getState().showPanel(true)
}
