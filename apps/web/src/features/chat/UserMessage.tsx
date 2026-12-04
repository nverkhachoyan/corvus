import type { MessageDto } from '@corvus/shared'
import { useMemo, useState } from 'react'
import { Message, MessageContent } from '@/components/ai-elements/message'
import { RefChip } from '../files/RefChip.tsx'
import { splitContextPrompt } from './context.logic.ts'
import { UserMessageActions } from './MessageActions.tsx'

export function UserMessage({
  message,
  streaming,
  onEdit,
  onSelectRef,
}: {
  message: MessageDto
  streaming: boolean
  onEdit: (content: string) => void
  onSelectRef: (ref: string) => void
}) {
  const { context, text } = useMemo(() => splitContextPrompt(message.content), [message.content])
  const long = isLongPrompt(text)
  const [expanded, setExpanded] = useState(false)
  const collapsed = long && !expanded
  return (
    <Message from="user" className="message-row message-row--user">
      <div className="message-user-wrap">
        <MessageContent className="message-bubble message-bubble--user">
          {context.length > 0 && (
            <ul className="message-passages" aria-label="Passages">
              {context.map((c) => (
                <li key={`${c.ref}|${c.quote ?? ''}`} className="message-passage">
                  <RefChip refString={c.ref} active={false} onSelect={onSelectRef} />
                  {c.quote && <q className="message-passage-quote">{c.quote}</q>}
                </li>
              ))}
            </ul>
          )}
          <div className={collapsed ? 'message-user-text message-user-text--collapsed' : undefined}>
            {text}
          </div>
          {long && (
            <button
              type="button"
              className="message-user-more"
              aria-expanded={expanded}
              onClick={() => setExpanded((on) => !on)}
            >
              {expanded ? 'Show less' : 'Show more'}
            </button>
          )}
        </MessageContent>
        <UserMessageActions
          content={message.content}
          streaming={streaming}
          onEdit={() => onEdit(message.content)}
        />
      </div>
    </Message>
  )
}

/** A pasted listing or long question: shown clipped until opened, so it doesn't fill the chat. */
function isLongPrompt(text: string): boolean {
  return text.length > 700 || text.split('\n').length > 10
}
