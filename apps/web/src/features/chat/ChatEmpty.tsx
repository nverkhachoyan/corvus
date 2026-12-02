import type { SourceDto } from '@corvus/shared'
import { Suggestion, Suggestions } from '@/components/ai-elements/suggestion'
import { useTags } from '../../api/annotations.ts'
import { formatRoute, useNotebookId } from '../../state/route.ts'
import { emptyChat } from './empty.logic.ts'

/** An empty chat: a heading and prompts suited to the notebook's sources (M17). */
export function ChatEmpty({
  sources,
  inReader,
  canChat,
  noSources,
  streaming,
  onSelectPrompt,
}: {
  sources: readonly SourceDto[]
  inReader: boolean
  canChat: boolean
  noSources: boolean
  streaming: boolean
  onSelectPrompt: (text: string) => void
}) {
  const notebookId = useNotebookId()
  const hasMarks = (useTags().data ?? []).length > 0
  const { heading, prompts } = emptyChat(sources, { hasMarks, inReader })
  return (
    <div className="chat-empty">
      <h1 className="chat-empty-heading">{heading}</h1>
      {noSources && (
        <p className="chat-empty-note">
          No sources yet. <a href={formatRoute({ view: 'sources' }, notebookId)}>Add one</a> so
          Corvus has something to read.
        </p>
      )}
      {canChat && !noSources && (
        <Suggestions className="prompt-list justify-start" aria-label="Suggested prompts">
          {prompts.map((text) => (
            <Suggestion
              key={text}
              suggestion={text}
              className="min-h-9 text-base text-foreground hover:border-[var(--primary-line)] hover:bg-accent hover:text-foreground pointer-coarse:min-h-11"
              disabled={streaming}
              onClick={onSelectPrompt}
            />
          ))}
        </Suggestions>
      )}
    </div>
  )
}
