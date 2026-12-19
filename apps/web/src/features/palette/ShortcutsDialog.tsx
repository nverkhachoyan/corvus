import './palette.css'
import '../library/generate-dialog.css'
import { X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { Kbd } from '@/components/ui/kbd'
import { modKeyParts } from '../../lib/platform.ts'

type ShortcutsDialogProps = {
  open: boolean
  onClose: () => void
}

function buildSections(): {
  title: string
  items: { keys: readonly string[]; label: string }[]
}[] {
  return [
    {
      title: 'Workbench',
      items: [
        { keys: modKeyParts('K'), label: 'Command palette & code search' },
        { keys: modKeyParts('B'), label: 'Toggle sidebar' },
        { keys: modKeyParts('\\'), label: 'Toggle Library / study panel' },
        { keys: ['Alt', 'N'], label: 'New chat' },
        { keys: ['Esc'], label: 'Close open file or drawer' },
        { keys: ['?'], label: 'Show keyboard shortcuts' },
      ],
    },
    {
      title: 'Chat & forms',
      items: [
        { keys: ['Enter'], label: 'Send message' },
        { keys: ['Shift', 'Enter'], label: 'New line' },
        { keys: ['/'], label: 'Slash commands' },
        { keys: ['@'], label: 'Attach file, book, source or tag' },
        { keys: modKeyParts('↵'), label: 'Submit dialog or save note' },
      ],
    },
    {
      title: 'File viewer',
      items: [
        { keys: ['Click #'], label: 'Select single line' },
        { keys: ['Shift', 'Click #'], label: 'Select line range for Ask / Quiz' },
        { keys: ['Crumb'], label: 'Browse parent folder' },
      ],
    },
    {
      title: 'Quiz & flashcards',
      items: [
        { keys: ['1–6', 'A–F'], label: 'Choose a quiz answer' },
        { keys: ['Enter'], label: 'Check, then continue' },
        { keys: ['Space'], label: 'Show flashcard answer' },
        { keys: ['1–4'], label: 'Rate card (1–2 in practice)' },
        { keys: ['Z'], label: 'Undo last spaced-review rating' },
        { keys: ['←', '→'], label: 'Previous / next card' },
      ],
    },
  ]
}

export function ShortcutsDialog({ open, onClose }: ShortcutsDialogProps) {
  const sections = buildSections()
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
    >
      <DialogContent sheet showCloseButton={false} className="shortcuts-dialog gap-0 p-0">
        <header className="gen-dialog-head">
          <DialogTitle className="gen-dialog-title">Keyboard shortcuts</DialogTitle>
          <DialogClose
            render={
              <Button
                variant="ghost"
                size="icon-sm"
                className="gen-dialog-close"
                aria-label="Close"
              />
            }
          >
            <X size={16} aria-hidden="true" />
          </DialogClose>
        </header>
        <div className="shortcuts-grid">
          {sections.map((section) => (
            <section key={section.title} className="shortcuts-section">
              <h2 className="section-label">{section.title}</h2>
              <ul className="shortcuts-list">
                {section.items.map((item) => (
                  <li key={item.label} className="shortcuts-row">
                    <span>{item.label}</span>
                    <span className="shortcuts-keys">
                      {item.keys.map((k) => (
                        <Kbd key={k} className="mono">
                          {k}
                        </Kbd>
                      ))}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  )
}
