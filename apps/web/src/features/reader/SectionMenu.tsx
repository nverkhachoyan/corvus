import { Ellipsis, Flag, ScrollText } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'

type Props = {
  /** Open extraction notes in this section; the item is left out when there are none. */
  noteCount: number
  /** The reader's saved fixes in this section, which show with the notes to be undone. */
  fixCount: number
  showNotes: boolean
  onToggleNotes: () => void
  /** Shows the whole chapter on one page; left out where the page has its own toggle. */
  onWholeChapter?: () => void
}

/**
 * The section's checks against the PDF, and the switch to reading the whole chapter on one page,
 * behind one button beside Ask, Quiz and Cards, so they stay out of the header.
 */
export function SectionMenu({
  noteCount,
  fixCount,
  showNotes,
  onToggleNotes,
  onWholeChapter,
}: Props) {
  if (noteCount === 0 && fixCount === 0 && !onWholeChapter) return null
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={<Button variant="ghost" size="icon-sm" aria-label="More section actions" />}
      >
        <Ellipsis size={16} aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent side="bottom" align="start" sideOffset={4} className="min-w-48">
        {onWholeChapter && (
          <DropdownMenuItem onClick={onWholeChapter}>
            <ScrollText size={14} aria-hidden="true" />
            <span>Whole chapter on one page</span>
          </DropdownMenuItem>
        )}
        {(noteCount > 0 || fixCount > 0) && (
          <DropdownMenuItem onClick={onToggleNotes}>
            <Flag size={14} aria-hidden="true" />
            <span>
              {showNotes ? 'Hide' : 'Show'}{' '}
              {noteCount > 0
                ? `${noteCount} extraction ${noteCount === 1 ? 'note' : 'notes'}`
                : `${fixCount} ${fixCount === 1 ? 'fix' : 'fixes'}`}
            </span>
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
