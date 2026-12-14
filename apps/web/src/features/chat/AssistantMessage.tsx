import { modelBrandForId, modelNameForId } from '@corvus/client/models'
import { expandBareRanges, isParsedRef, splitRefs } from '@corvus/client/refs'
import { thinkingSegments, unfinishedToolCallId } from '@corvus/client/thinking'
import { type ToolInput, writingLabel } from '@corvus/client/turn'
import type { ChatEvent, MessageDto } from '@corvus/shared/chat'
import type { ProviderDto } from '@corvus/shared/providers'
import { RotateCw } from 'lucide-react'
import { memo } from 'react'
import { Message, MessageContent } from '@/components/ai-elements/message'
import { Shimmer } from '@/components/ai-elements/shimmer'
import { useShowThinking } from '../../api/settings.ts'
import { useBookIds } from '../../api/status.ts'
import { useDialogsStore } from '../../state/dialogs.ts'
import { AnswerBody } from '../explorer/ExplorerFrame.tsx'
import { answerTitle, pinPlaces } from '../reader/pin.logic.ts'
import { ArtifactLinks } from './ArtifactLinks.tsx'
import { answerCardPropsEqual, type TurnEnd } from './answerCard.logic.ts'
import { EditedFiles } from './EditedFiles.tsx'
import { type AnswerVersions, AssistantMessageActions, type ModelTag } from './MessageActions.tsx'
import { StudyLogChips } from './StudyLogChips.tsx'
import { ThinkingBlock } from './ThinkingBlock.tsx'
import { ToolCalls, ToolStepName } from './ToolCalls.tsx'

function formatAssistantTag(
  model: string | null | undefined,
  effort: string | null | undefined,
  fastMode: boolean | undefined,
  providers: readonly ProviderDto[],
): ModelTag | null {
  const parts: string[] = []
  if (model) parts.push(modelNameForId(model, providers))
  if (effort && effort !== 'default') parts.push(effort)
  if (fastMode) parts.push('fast')
  if (parts.length === 0) return null
  return { brand: model ? modelBrandForId(model, providers) : null, label: parts.join(' · ') }
}

function extractCitedRefs(content: string, sourceIds: readonly string[]): string[] {
  if (sourceIds.length === 0 || content.length === 0) return []
  const seen = new Set<string>()
  const refs: string[] = []
  for (const seg of splitRefs(content, sourceIds)) {
    if (isParsedRef(seg) && !seen.has(seg.ref)) {
      seen.add(seg.ref)
      refs.push(seg.ref)
    }
  }
  return refs
}

type LiveTurn = {
  streaming: boolean
  threadId: string | null
  writing: ToolInput | null
}

type AnswerCardProps = {
  text: string
  events: readonly ChatEvent[]
  message: MessageDto | null
  live: LiveTurn | null
  terminal: TurnEnd | null
  prevUserPrompt: string | null
  sourceIds: readonly string[]
  providers: readonly ProviderDto[]
  streaming: boolean
  onSelectRef: (ref: string) => void
  onRegenerate: (prompt: string) => void
  onRetry?: (() => void) | null
  versions?: AnswerVersions | null
}

// Shared by live turns and stored messages under one key so explorer iframes don't reload on completion.
export const AnswerCard = memo(function AnswerCard({
  text,
  events,
  message,
  live,
  terminal,
  prevUserPrompt,
  sourceIds,
  providers,
  streaming,
  onSelectRef,
  onRegenerate,
  onRetry = null,
  versions = null,
}: AnswerCardProps) {
  const openGenerate = useDialogsStore((s) => s.openGenerate)
  const turnStreaming = live?.streaming ?? false
  const showThinking = useShowThinking()
  const thinking = showThinking ? thinkingSegments(events) : []
  const lastThinking = thinking[thinking.length - 1]
  const liveThinking =
    turnStreaming && lastThinking && lastThinking.durationMs === null ? lastThinking.key : null
  const writing = turnStreaming && live?.writing ? writingLabel(live.writing) : null
  const indicator =
    writing ?? (turnStreaming && text.length === 0 && liveThinking === null ? 'Thinking…' : null)
  const failedStep = terminal !== null ? unfinishedToolCallId(events) : null
  const caret = turnStreaming && indicator === null && text.length > 0
  const cardClass = live
    ? `message-card message-card--live${caret ? ' message-card--streaming' : ''}`
    : 'message-card'

  return (
    <Message from="assistant" className="message-row message-row--assistant">
      <MessageContent className={cardClass}>
        <ToolCalls
          events={events}
          live={turnStreaming}
          terminal={terminal?.status ?? null}
          sourceIds={sourceIds}
          onSelectRef={onSelectRef}
        />
        <AnswerBody
          text={text}
          events={events}
          thinking={thinking}
          renderThinking={(segment) => (
            <ThinkingBlock
              segment={segment}
              live={segment.key === liveThinking}
              sourceIds={sourceIds}
              onSelectRef={onSelectRef}
            />
          )}
          liveThreadId={turnStreaming ? (live?.threadId ?? null) : null}
          emptyText={message && terminal === null ? 'No text in this answer.' : undefined}
          sourceIds={sourceIds}
          onSelectRef={onSelectRef}
        />
        <ArtifactLinks events={events} />
        <StudyLogChips events={events} />
        <EditedFiles
          events={events}
          threadId={message?.threadId ?? live?.threadId ?? null}
          onSelectRef={onSelectRef}
        />

        {indicator !== null && (
          <div className="streaming-indicator">
            <span className="streaming-dot" aria-hidden="true" />
            <Shimmer>{indicator}</Shimmer>
          </div>
        )}

        {message ? (
          <StoredActions
            message={message}
            prevUserPrompt={prevUserPrompt}
            sourceIds={sourceIds}
            providers={providers}
            streaming={streaming}
            versions={versions}
            onQuizCited={(refsText) => openGenerate('quiz', refsText)}
            onRegenerate={onRegenerate}
          />
        ) : null}

        {terminal !== null && (
          <div
            className={
              terminal.status === 'failed'
                ? 'turn-status turn-status--failed'
                : 'turn-status turn-status--interrupted'
            }
            role={terminal.status === 'failed' ? 'alert' : 'status'}
          >
            <span>
              {terminal.status === 'failed' ? 'Failed' : 'Stopped'}
              {failedStep !== null && (
                <>
                  {' during '}
                  <ToolStepName events={events} id={failedStep} />
                </>
              )}
              {terminal.status === 'failed' && terminal.error ? `: ${terminal.error}` : ''}
            </span>
            {onRetry && <RetryButton onRetry={onRetry} />}
          </div>
        )}
      </MessageContent>
    </Message>
  )
}, answerCardPropsEqual)

export function RetryButton({ onRetry }: { onRetry: () => void }) {
  return (
    <button type="button" className="turn-retry" onClick={onRetry}>
      <RotateCw size={13} aria-hidden="true" />
      Try again
    </button>
  )
}

function StoredActions({
  message,
  prevUserPrompt,
  sourceIds,
  providers,
  streaming,
  versions,
  onQuizCited,
  onRegenerate,
}: {
  message: MessageDto
  prevUserPrompt: string | null
  sourceIds: readonly string[]
  providers: readonly ProviderDto[]
  streaming: boolean
  versions: AnswerVersions | null
  onQuizCited: (refsText: string) => void
  onRegenerate: (prompt: string) => void
}) {
  const bookIds = useBookIds()
  const openPin = useDialogsStore((s) => s.openPin)
  const shown = expandBareRanges(message.content, sourceIds)
  const citedRefs = extractCitedRefs(shown, sourceIds)
  const onPin =
    pinPlaces(citedRefs, bookIds).length > 0
      ? () =>
          openPin({
            title: answerTitle(message.content),
            body: shown,
            refs: citedRefs,
            explorerId: null,
            threadId: message.threadId,
          })
      : null
  return (
    <AssistantMessageActions
      content={message.content}
      citedRefs={citedRefs}
      onPin={onPin}
      prevUserPrompt={prevUserPrompt}
      modelTag={formatAssistantTag(message.model, message.effort, message.fastMode, providers)}
      streaming={streaming}
      versions={versions}
      onQuizCited={onQuizCited}
      onRegenerate={onRegenerate}
    />
  )
}
