import type { MessageDto } from '@corvus/shared'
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
    <div className="message-row message-row--user">
      <div className="message-user-wrap">
        <div className="message-bubble message-bubble--user">{message.content}</div>
        <UserMessageActions
          content={message.content}
          streaming={streaming}
          onEdit={() => onEdit(message.content)}
        />
      </div>
    </div>
  )
}
