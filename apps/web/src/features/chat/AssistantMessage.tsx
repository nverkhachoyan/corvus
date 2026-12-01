import type { MessageDto, ProviderDto } from '@corvus/shared'
import { modelNameForId } from '../../lib/prefs.ts'
import { expandBareRanges, isParsedRef, splitRefs } from '../../lib/refs.ts'
import { useDialogsStore } from '../../state/dialogs.ts'
import { ArtifactLinks } from './ArtifactLinks.tsx'
import { AnswerBody } from './explorer/ExplorerFrame.tsx'
import { AssistantMessageActions } from './MessageActions.tsx'
import { ToolCalls } from './ToolCalls.tsx'

function formatAssistantTag(
  model: string | null | undefined,
  effort: string | null | undefined,
  fastMode: boolean | undefined,
  providers: readonly ProviderDto[],
): string | null {
  const parts: string[] = []
  if (model) parts.push(modelNameForId(model, providers))
  if (effort && effort !== 'default') parts.push(effort)
  if (fastMode) parts.push('fast')
  return parts.length > 0 ? parts.join(' · ') : null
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

export function AssistantMessage({
  message,
  prevUserPrompt,
  sourceIds,
  providers,
  streaming,
  onSelectRef,
  onRegenerate,
}: {
  message: MessageDto
  prevUserPrompt: string | null
  sourceIds: readonly string[]
  providers: readonly ProviderDto[]
  streaming: boolean
  onSelectRef: (ref: string) => void
  onRegenerate: (prompt: string) => void
}) {
  const openGenerate = useDialogsStore((s) => s.openGenerate)
  const shown = expandBareRanges(message.content, sourceIds)
  const citedRefs = extractCitedRefs(shown, sourceIds)
  const modelTag = formatAssistantTag(message.model, message.effort, message.fastMode, providers)

  return (
    <article className="message-row message-row--assistant">
      <div className="message-card">
        <ToolCalls events={message.events} live={false} />
        <AnswerBody
          text={message.content}
          events={message.events}
          liveThreadId={null}
          emptyText="No text in this answer."
          sourceIds={sourceIds}
          onSelectRef={onSelectRef}
        />
        <ArtifactLinks events={message.events} />
        <AssistantMessageActions
          content={message.content}
          citedRefs={citedRefs}
          prevUserPrompt={prevUserPrompt}
          modelTag={modelTag}
          streaming={streaming}
          onQuizCited={(refsText) => openGenerate('quiz', refsText)}
          onRegenerate={onRegenerate}
        />
      </div>
    </article>
  )
}
