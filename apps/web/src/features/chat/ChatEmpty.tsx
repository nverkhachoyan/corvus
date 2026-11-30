import { formatRoute, useNotebookId } from '../../state/route.ts'

const SUGGESTED_PROMPTS = [
  'Where am I?',
  'What did I do this week?',
  'Review my latest code',
  "Quiz me on this week's work",
] as const

export function ChatEmpty({
  canChat,
  noSources,
  streaming,
  onSelectPrompt,
}: {
  canChat: boolean
  noSources: boolean
  streaming: boolean
  onSelectPrompt: (text: string) => void
}) {
  const notebookId = useNotebookId()
  return (
    <div className="chat-empty">
      <h1 className="chat-empty-heading">Ask about your repo, notes, or latest work.</h1>
      {noSources && (
        <p className="chat-empty-note">
          No sources yet. <a href={formatRoute({ view: 'sources' }, notebookId)}>Add one</a> so
          Corvus has something to read.
        </p>
      )}
      {canChat && !noSources && (
        <ul className="prompt-list" aria-label="Suggested prompts">
          {SUGGESTED_PROMPTS.map((text) => (
            <li key={text}>
              <button
                type="button"
                className="prompt-chip"
                disabled={streaming}
                onClick={() => onSelectPrompt(text)}
              >
                {text}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
