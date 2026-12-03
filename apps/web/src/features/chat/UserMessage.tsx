import type { MessageDto } from '@corvus/shared'
import { useMemo } from 'react'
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
          {text}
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
