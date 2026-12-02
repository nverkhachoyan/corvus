import { Menu } from '@base-ui/react/menu'
import { Ellipsis, FileText, Flag } from 'lucide-react'

type Props = {
  /** Open extraction notes in this section; the item is left out when there are none. */
  noteCount: number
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
export function SectionMenu({ noteCount, showNotes, onToggleNotes, pdfPage, onPdf }: Props) {
  if (noteCount === 0 && pdfPage === null) return null
  return (
    <Menu.Root>
      <Menu.Trigger className="btn btn--ghost btn--icon" aria-label="More section actions">
        <Ellipsis size={16} aria-hidden="true" />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner side="bottom" align="start" sideOffset={4} className="select-positioner">
          <Menu.Popup className="select-popup menu-popup">
            {noteCount > 0 && (
              <Menu.Item className="menu-item" onClick={onToggleNotes}>
                <Flag size={14} aria-hidden="true" />
                <span>
                  {showNotes ? 'Hide' : 'Show'} {noteCount} extraction{' '}
                  {noteCount === 1 ? 'note' : 'notes'}
                </span>
              </Menu.Item>
            )}
            {pdfPage !== null && (
              <Menu.Item className="menu-item" onClick={() => onPdf(pdfPage)}>
                <FileText size={14} aria-hidden="true" />
                <span>View PDF page</span>
              </Menu.Item>
            )}
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  )
}
