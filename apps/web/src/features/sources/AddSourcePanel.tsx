import { BookOpen, FileUp, FolderGit2, Globe } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { UploadPdfForm } from '../pdf/UploadPdfForm.tsx'
import { AddSourceForm } from './AddSourceForm.tsx'
import { UploadSourcesForm } from './UploadSourcesForm.tsx'
import { WebsiteSourceForm } from './WebsiteSourceForm.tsx'

export type AddSourceMode = 'upload' | 'pdf' | 'website' | 'path'

const MODES = [
  { value: 'upload', label: 'Upload files', short: 'Files', Icon: FileUp },
  { value: 'pdf', label: 'Book from a PDF', short: 'PDF', Icon: BookOpen },
  { value: 'website', label: 'Website', short: 'Web', Icon: Globe },
  { value: 'path', label: 'Folder or repo', short: 'Folder', Icon: FolderGit2 },
] as const

type AddSourcePanelProps = {
  onAdded: (sourceIds: string[]) => void
  onCancel: () => void
  className?: string
  /** Above the mode switch, such as a dialog's title bar. */
  head?: ReactNode
}

/**
 * Adding a source: upload Markdown files, turn a PDF or a website into a book, or point at a
 * folder or git repo on the server.
 */
export function AddSourcePanel({ onAdded, onCancel, className, head }: AddSourcePanelProps) {
  const [mode, setMode] = useState<AddSourceMode>('upload')
  const modeSwitch = (
    <div className="source-mode-bar">
      <ToggleGroup
        className="source-mode w-full"
        aria-label="How to add"
        value={[mode]}
        onValueChange={(next) => {
          const picked = next[0]
          if (
            picked === 'upload' ||
            picked === 'pdf' ||
            picked === 'website' ||
            picked === 'path'
          ) {
            setMode(picked)
          }
        }}
      >
        {MODES.map(({ value, label, short, Icon }) => (
          <ToggleGroupItem
            key={value}
            value={value}
            className="source-mode-option"
            aria-label={label}
          >
            <Icon size={14} aria-hidden="true" />
            <span className="source-mode-long">{label}</span>
            <span className="source-mode-short">{short}</span>
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
    </div>
  )
  const fullHead = (
    <>
      {head}
      {modeSwitch}
    </>
  )

  if (mode === 'pdf') {
    return (
      <UploadPdfForm className={className} head={fullHead} onDone={onCancel} onCancel={onCancel} />
    )
  }
  if (mode === 'website') {
    return (
      <WebsiteSourceForm
        className={className}
        head={fullHead}
        onAdded={onAdded}
        onCancel={onCancel}
      />
    )
  }
  return mode === 'upload' ? (
    <UploadSourcesForm
      className={className}
      head={fullHead}
      onAdded={onAdded}
      onCancel={onCancel}
    />
  ) : (
    <AddSourceForm
      className={className}
      head={fullHead}
      onAdded={(id) => onAdded([id])}
      onCancel={onCancel}
    />
  )
}
