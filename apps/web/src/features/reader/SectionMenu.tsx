import { Ellipsis, Flag, Lightbulb, ScrollText } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'

type Props = {
  noteCount: number
  fixCount: number
  showNotes: boolean
  onToggleNotes: () => void
  onWholeChapter?: () => void
  onWarmup?: () => void
}

export function SectionMenu({
  noteCount,
  fixCount,
  showNotes,
  onToggleNotes,
  onWholeChapter,
  onWarmup,
}: Props) {
  if (noteCount === 0 && fixCount === 0 && !onWholeChapter && !onWarmup) return null
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={<Button variant="ghost" size="icon-sm" aria-label="More section actions" />}
      >
        <Ellipsis size={16} aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent side="bottom" align="start" sideOffset={4} className="min-w-48">
        {onWholeChapter && (
          <DropdownMenuItem onClick={onWholeChapter}>
            <ScrollText size={14} aria-hidden="true" />
            <span>Whole chapter on one page</span>
          </DropdownMenuItem>
        )}
        {onWarmup && (
          <DropdownMenuItem onClick={onWarmup}>
            <Lightbulb size={14} aria-hidden="true" />
            <span>Warm-up questions</span>
          </DropdownMenuItem>
        )}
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
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
