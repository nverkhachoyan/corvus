import { Cpu, Ellipsis, Pencil, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'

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
    <DropdownMenu>
      <DropdownMenuTrigger
        disabled={disabled}
        render={<Button variant="ghost" size="icon-sm" aria-label={`${name} actions`} />}
      >
        <Ellipsis size={16} aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent side="bottom" align="end" sideOffset={4} className="min-w-44">
        <DropdownMenuItem onClick={onRename}>
          <Pencil size={14} aria-hidden="true" />
          <span>Rename</span>
        </DropdownMenuItem>
        <DropdownMenuItem onClick={onDefaultModel}>
          <Cpu size={14} aria-hidden="true" />
          <span>Default model…</span>
        </DropdownMenuItem>
        <DropdownMenuItem variant="destructive" onClick={onDelete}>
          <Trash2 size={14} aria-hidden="true" />
          <span>Delete</span>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
