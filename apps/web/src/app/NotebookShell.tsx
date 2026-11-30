import { Link } from '@tanstack/react-router'
import { useEffect } from 'react'
import { useNotebooks } from '../api/notebooks.ts'
import { useLayoutStore } from '../state/layout.ts'
import { useNotebookId } from '../state/route.ts'
import { StateLine } from '../ui/StateLine.tsx'
import { Shell } from './Shell.tsx'

/** `#/n/:notebookId`: the shell around a notebook's views, or a way home if it doesn't exist. */
export function NotebookShell() {
  const notebookId = useNotebookId()
  const notebooksQuery = useNotebooks()
  const missing =
    notebooksQuery.data !== undefined && !notebooksQuery.data.some((n) => n.id === notebookId)

  // A file open in the rail belongs to the notebook it came from.
  useEffect(() => {
    if (notebookId) useLayoutStore.getState().closeFile()
  }, [notebookId])

  if (missing) {
    return (
      <div className="home">
        <main className="home-main">
          <StateLine error>
            There's no notebook "{notebookId}". It may have been deleted.{' '}
            <Link to="/">All notebooks</Link>
          </StateLine>
        </main>
      </div>
    )
  }
  return <Shell />
}
