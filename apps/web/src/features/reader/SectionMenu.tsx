import { Ellipsis, FileText, Flag } from 'lucide-react'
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
  /** The section's first PDF page, or null when it names none. */
  pdfPage: number | null
  onPdf: (page: number) => void
}

/**
 * The section's checks against the PDF, behind one button beside Ask, Quiz and Cards: they're
 * for fixing the transcription, not for reading, so they stay out of the header.
 */
export function SectionMenu({
  noteCount,
  fixCount,
  showNotes,
  onToggleNotes,
  pdfPage,
  onPdf,
}: Props) {
  if (noteCount === 0 && fixCount === 0 && pdfPage === null) return null
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={<Button variant="ghost" size="icon-sm" aria-label="More section actions" />}
      >
        <Ellipsis size={16} aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent side="bottom" align="start" sideOffset={4} className="min-w-48">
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
        {pdfPage !== null && (
          <DropdownMenuItem onClick={() => onPdf(pdfPage)}>
            <FileText size={14} aria-hidden="true" />
            <span>View PDF page</span>
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
