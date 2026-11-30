import { useCallback, useMemo } from 'react'
import { useStatus } from '../../api/status.ts'
import { useDialogsStore } from '../../state/dialogs.ts'
import { useLayoutStore } from '../../state/layout.ts'
import { navigate } from '../../state/route.ts'
import { isDirRef } from '../files/FileBrowserDialog.tsx'
import { bookTarget } from './book.logic.ts'
import { guideTarget } from './reader.logic.ts'

/**
 * Opens a ref where it belongs: a book's section in the Reader (ADR-0013), a guide's section in the Reader at the cited lines (ADR-0008),
 * a folder in the file browser, and any other file in the rail.
 */
export function useOpenRef(): (ref: string) => void {
  const statusQuery = useStatus()
  const openRef = useLayoutStore((s) => s.openRef)
  const openFileBrowser = useDialogsStore((s) => s.openFileBrowser)
  const sources = statusQuery.data?.sources
  const guideIds = useMemo(
    () => new Set((sources ?? []).filter((s) => s.kind === 'guide').map((s) => s.id)),
    [sources],
  )
  const bookIds = useMemo(
    () => new Set((sources ?? []).filter((s) => s.kind === 'book').map((s) => s.id)),
    [sources],
  )

  return useCallback(
    (ref: string) => {
      const book = bookTarget(ref, bookIds)
      if (book) {
        navigate({ view: 'book', ...book })
        return
      }
      const target = guideTarget(ref, guideIds)
      if (target) {
        navigate({ view: 'read', ...target })
        return
      }
      if (isDirRef(ref)) openFileBrowser(ref)
      else openRef(ref)
    },
    [bookIds, guideIds, openFileBrowser, openRef],
  )
}
