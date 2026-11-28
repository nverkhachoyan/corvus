import { Dialog } from '@base-ui/react/dialog'
import { Keyboard, X } from 'lucide-react'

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
      { keys: ['⌘', '\\'], label: 'Toggle Library & File panel' },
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
    title: 'Quiz review',
    items: [
      { keys: ['J', 'K'], label: 'Next / previous question' },
      { keys: ['1–4'], label: 'Choose option A–D' },
      { keys: ['Enter'], label: 'Submit quiz' },
    ],
  },
  {
    title: 'Flashcards',
    items: [
      { keys: ['Space'], label: 'Flip card' },
      { keys: ['←', '→'], label: 'Previous / next card' },
      { keys: ['1', '2'], label: 'Mark review again / got it' },
      { keys: ['S'], label: 'Shuffle deck' },
    ],
  },
]

export function ShortcutsDialog({ open, onClose }: ShortcutsDialogProps) {
  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop className="dialog-backdrop" />
        <Dialog.Popup className="shortcuts-dialog">
          <header className="gen-dialog-head">
            <span className="lib-tool-icon" aria-hidden="true">
              <Keyboard size={15} />
            </span>
            <Dialog.Title className="gen-dialog-title">Keyboard shortcuts</Dialog.Title>
            <Dialog.Close
              type="button"
              className="btn btn--ghost btn--icon gen-dialog-close"
              aria-label="Close"
            >
              <X size={16} aria-hidden="true" />
            </Dialog.Close>
          </header>
          <div className="shortcuts-grid">
            {SECTIONS.map((section) => (
              <section key={section.title} className="shortcuts-section">
                <h2 className="label-mono">{section.title}</h2>
                <ul className="shortcuts-list">
                  {section.items.map((item) => (
                    <li key={item.label} className="shortcuts-row">
                      <span>{item.label}</span>
                      <span className="shortcuts-keys">
                        {item.keys.map((k) => (
                          <kbd key={k} className="kbd mono">
                            {k}
                          </kbd>
                        ))}
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
