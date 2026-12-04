import { Flag } from 'lucide-react'
import { Button } from '@/components/ui/button'

type Props = {
  /** Open extraction notes on the page; nothing shows when there are none and no fixes. */
  noteCount: number
  /** The reader's saved fixes on the page, which show with the notes to be undone. */
  fixCount: number
  showNotes: boolean
  onToggle: () => void
}

/**
 * Shows or hides the PDF extraction's notes (and the reader's fixes) beside Ask, Quiz and Cards.
 * Only a book from a PDF with something left to check has it.
 */
export function NotesToggle({ noteCount, fixCount, showNotes, onToggle }: Props) {
  if (noteCount === 0 && fixCount === 0) return null
  const what =
    noteCount > 0
      ? `${noteCount} extraction ${noteCount === 1 ? 'note' : 'notes'}`
      : `${fixCount} ${fixCount === 1 ? 'fix' : 'fixes'}`
  return (
    <Button type="button" variant="ghost" aria-pressed={showNotes} onClick={onToggle}>
      <Flag size={15} aria-hidden="true" />
      <span>
        {showNotes ? 'Hide' : 'Show'} {what}
      </span>
    </Button>
  )
}
