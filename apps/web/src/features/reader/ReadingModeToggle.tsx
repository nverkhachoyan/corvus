import { Rows3, ScrollText } from 'lucide-react'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { type ReadingMode, useReadingStore } from '../../state/reading.ts'

/**
 * Whether a chapter reads one section at a time or all on one page. The page it sits on says
 * what happens on a switch, so the reader keeps their place.
 */
export function ReadingModeToggle({ onSwitch }: { onSwitch: (mode: ReadingMode) => void }) {
  const mode = useReadingStore((s) => s.mode)
  return (
    <ToggleGroup
      className="reading-mode"
      variant="outline"
      size="sm"
      spacing={0}
      aria-label="How to read the chapter"
      value={[mode]}
      onValueChange={(next) => {
        const picked = next[0]
        if ((picked === 'sections' || picked === 'chapter') && picked !== mode) onSwitch(picked)
      }}
    >
      <ToggleGroupItem value="sections">
        <Rows3 aria-hidden="true" />
        <span>By section</span>
      </ToggleGroupItem>
      <ToggleGroupItem value="chapter">
        <ScrollText aria-hidden="true" />
        <span>Whole chapter</span>
      </ToggleGroupItem>
    </ToggleGroup>
  )
}
