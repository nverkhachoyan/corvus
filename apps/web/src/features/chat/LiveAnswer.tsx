import { expandBareRanges } from '../../lib/refs.ts'
import { useLayoutStore } from '../../state/layout.ts'
import { Markdown } from '../../ui/Markdown.tsx'
import { ArtifactLinks } from './ArtifactLinks.tsx'
import { ToolCalls } from './ToolCalls.tsx'
import {
  isTurnStreaming,
  type TurnState,
  turnEvents,
  turnTerminal,
  turnText,
} from './turn.logic.ts'

export function LiveAnswer({
  turnState,
  sourceIds,
  onSelectRef,
}: {
  turnState: TurnState
  sourceIds: readonly string[]
  onSelectRef: (ref: string) => void
}) {
  const activeRef = useLayoutStore((s) => s.fileRef)
  const streaming = isTurnStreaming(turnState)
  const liveText = turnText(turnState)
  const liveEvents = turnEvents(turnState)
  const terminal = turnTerminal(turnState)

  return (
    <article className="message-row message-row--assistant">
      <div className="message-card message-card--live">
        <ToolCalls events={liveEvents} live={streaming} />

        {liveText.length > 0 && (
          <Markdown
            content={expandBareRanges(liveText, sourceIds)}
            sourceIds={sourceIds}
            activeRef={activeRef}
            onSelectRef={onSelectRef}
          />
        )}

        <ArtifactLinks events={liveEvents} />

        {streaming && liveText.length === 0 && (
          <div className="streaming-indicator">
            <span className="streaming-dot" aria-hidden="true" />
            <span>Thinking…</span>
          </div>
        )}

        {terminal !== null && (
          <div
            className={
              terminal.status === 'failed'
                ? 'turn-status turn-status--failed'
                : 'turn-status turn-status--interrupted'
            }
            role={terminal.status === 'failed' ? 'alert' : 'status'}
          >
            {terminal.status === 'failed'
              ? `Failed${terminal.error ? `: ${terminal.error}` : ''}`
              : 'Stopped'}
          </div>
        )}
      </div>
    </article>
  )
}
