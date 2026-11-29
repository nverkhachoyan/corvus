import { Toggle } from '@base-ui/react/toggle'
import { ToggleGroup } from '@base-ui/react/toggle-group'
import { FileUp, FolderGit2 } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { AddSourceForm } from './AddSourceForm.tsx'
import { UploadSourcesForm } from './UploadSourcesForm.tsx'

export type AddSourceMode = 'upload' | 'path'

const MODES = [
  { value: 'upload', label: 'Upload files', Icon: FileUp },
  { value: 'path', label: 'Folder or repo', Icon: FolderGit2 },
] as const

type AddSourcePanelProps = {
  onAdded: (sourceIds: string[]) => void
  onCancel: () => void
  className?: string
  /** Above the mode switch, such as a dialog's title bar. */
  head?: ReactNode
}

/** Adding a source: upload Markdown files, or point at a folder or git repo on the server. */
export function AddSourcePanel({ onAdded, onCancel, className, head }: AddSourcePanelProps) {
  const [mode, setMode] = useState<AddSourceMode>('upload')
  const modeSwitch = (
    <div className="source-mode-bar">
      <ToggleGroup
        className="source-mode"
        aria-label="How to add"
        value={[mode]}
        onValueChange={(next) => {
          const picked = next[0]
          if (picked === 'upload' || picked === 'path') setMode(picked)
        }}
      >
        {MODES.map(({ value, label, Icon }) => (
          <Toggle key={value} value={value} className="source-mode-option">
            <Icon size={14} aria-hidden="true" />
            <span>{label}</span>
          </Toggle>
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
