import type { NotebookDto } from '@corvus/shared/notebooks'
import type { SourceDto } from '@corvus/shared/sources'
import { Suggestion, Suggestions } from '@/components/ai-elements/suggestion'
import { useTags } from '../../api/annotations.ts'
import { useNotebookHome } from '../../api/home.ts'
import { formatRoute, useNotebookId } from '../../state/route.ts'
import { emptyChat } from './empty.logic.ts'
import { NotebookHome } from './NotebookHome.tsx'
import { homePrompts } from './notebookHome.logic.ts'

export function ChatEmpty({
  home = false,
  notebook,
  sources,
  inReader,
  canChat,
  noSources,
  streaming,
  started = false,
  onSelectPrompt,
}: {
  home?: boolean
  notebook?: NotebookDto
  sources: readonly SourceDto[]
  inReader: boolean
  canChat: boolean
  noSources: boolean
  streaming: boolean
  started?: boolean
  onSelectPrompt: (text: string) => void
}) {
  const notebookId = useNotebookId()
  const hasMarks = (useTags().data ?? []).length > 0
  const homeState = useNotebookHome(home && !noSources).data
  const { heading, prompts } = emptyChat(sources, { hasMarks, inReader })
  const shown = home ? homePrompts(homeState?.suggestions ?? [], prompts) : prompts
  return (
    <div className={home ? 'chat-empty chat-empty--home' : 'chat-empty'}>
      {home ? (
        <NotebookHome notebook={notebook} sourceCount={sources.length} started={started} />
      ) : (
        <h1 className="chat-empty-heading">{heading}</h1>
      )}
      {!started && noSources && (
        <p className="chat-empty-note">
          No sources yet. <a href={formatRoute({ view: 'sources' }, notebookId)}>Add one</a> so
          Corvus has something to read.
        </p>
      )}
      {!started && canChat && !noSources && (
        <Suggestions className="prompt-list justify-start" aria-label="Suggested prompts">
          {shown.map((text) => (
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
