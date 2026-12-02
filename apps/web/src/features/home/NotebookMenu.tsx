import { Menu } from '@base-ui/react/menu'
import { Cpu, Ellipsis, Pencil, Trash2 } from 'lucide-react'

/** A notebook's actions on the home page: Rename, Default model… and Delete. */
export function NotebookMenu({
  name,
  disabled,
  onRename,
  onDefaultModel,
  onDelete,
}: {
  name: string
  disabled: boolean
  onRename: () => void
  onDefaultModel: () => void
  onDelete: () => void
}) {
  return (
    <Menu.Root>
      <Menu.Trigger
        className="btn btn--ghost btn--icon"
        aria-label={`${name} actions`}
        disabled={disabled}
      >
        <Ellipsis size={16} aria-hidden="true" />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner side="bottom" align="end" sideOffset={4} className="select-positioner">
          <Menu.Popup className="select-popup menu-popup">
            <Menu.Item className="menu-item" onClick={onRename}>
              <Pencil size={14} aria-hidden="true" />
              <span>Rename</span>
            </Menu.Item>
            <Menu.Item className="menu-item" onClick={onDefaultModel}>
              <Cpu size={14} aria-hidden="true" />
              <span>Default model…</span>
            </Menu.Item>
            <Menu.Item className="menu-item menu-item--danger" onClick={onDelete}>
              <Trash2 size={14} aria-hidden="true" />
              <span>Delete</span>
            </Menu.Item>
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  )
}
