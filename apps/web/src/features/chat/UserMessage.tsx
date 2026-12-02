import type { MessageDto } from '@corvus/shared'
import { Message, MessageContent } from '@/components/ai-elements/message'
import { UserMessageActions } from './MessageActions.tsx'

export function UserMessage({
  message,
  streaming,
  onEdit,
}: {
  message: MessageDto
  streaming: boolean
  onEdit: (content: string) => void
}) {
  return (
    <Message from="user" className="message-row message-row--user">
      <div className="message-user-wrap">
        <MessageContent className="message-bubble message-bubble--user">
          {message.content}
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
