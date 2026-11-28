import { Menu } from '@base-ui/react/menu'
import { Ellipsis, Pencil, Trash2 } from 'lucide-react'

type ThreadMenuProps = {
  onRename: () => void
  onDelete: () => void
}

/** The open chat's actions, beside its title: reachable on touch, where rows have no hover. */
export function ThreadMenu({ onRename, onDelete }: ThreadMenuProps) {
  return (
    <Menu.Root>
      <Menu.Trigger className="btn btn--ghost btn--icon" aria-label="Chat actions">
        <Ellipsis size={16} aria-hidden="true" />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner side="bottom" align="start" sideOffset={4} className="select-positioner">
          <Menu.Popup className="select-popup menu-popup">
            <Menu.Item className="menu-item" onClick={onRename}>
              <Pencil size={14} aria-hidden="true" />
              <span>Rename</span>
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
