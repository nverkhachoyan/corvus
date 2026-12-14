import './palette.css'
import '../library/generate-dialog.css'
import { X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { Kbd } from '@/components/ui/kbd'

type ShortcutsDialogProps = {
  open: boolean
  onClose: () => void
}

const SECTIONS: {
  title: string
  items: { keys: string[]; label: string }[]
}[] = [
  {
    title: 'Workbench',
    items: [
      { keys: ['⌘', 'K'], label: 'Command palette & code search' },
      { keys: ['⌘', 'B'], label: 'Toggle sidebar' },
      { keys: ['⌘', '\\'], label: 'Toggle Library' },
      { keys: ['Alt', 'N'], label: 'New chat' },
      { keys: ['Esc'], label: 'Close open file or drawer' },
      { keys: ['?'], label: 'Show keyboard shortcuts' },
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
    title: 'Quiz',
    items: [
      { keys: ['1–6', 'A–F'], label: 'Choose an answer' },
      { keys: ['Enter'], label: 'Check, then continue' },
    ],
  },
  {
    title: 'Flashcards',
    items: [
      { keys: ['Space'], label: 'Show answer' },
      { keys: ['1', '2'], label: 'Again / Got it' },
      { keys: ['1–4'], label: 'Again / Hard / Good / Easy (spaced review)' },
      { keys: ['Z'], label: 'Undo the last rating (spaced review)' },
      { keys: ['←', '→'], label: 'Previous / next card' },
    ],
  },
]

export function ShortcutsDialog({ open, onClose }: ShortcutsDialogProps) {
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
    >
      <DialogContent showCloseButton={false} className="shortcuts-dialog gap-0 p-0">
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
          {SECTIONS.map((section) => (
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
