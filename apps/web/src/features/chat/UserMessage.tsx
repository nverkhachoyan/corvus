import { isParsedRef, splitRefs } from '@corvus/client/refs'
import type { MessageDto } from '@corvus/shared/chat'
import { Hash, Sparkles, Wrench } from 'lucide-react'
import { type ReactNode, useMemo, useState } from 'react'
import { Message, MessageContent } from '@/components/ai-elements/message'
import { isDirRef } from '../files/FileBrowserDialog.tsx'
import { RefChip } from '../files/RefChip.tsx'
import { splitContextPrompt } from './context.logic.ts'
import { UserMessageActions } from './MessageActions.tsx'

/**
 * Renders user message text with inline Corvus refs turned into clickable `RefChip`s, stripping
 * single backticks that immediately wrap a matched ref (as inserted by `@` mentions).
 */
function renderUserText(
  text: string,
  sourceIds: readonly string[],
  onSelectRef: (ref: string) => void,
): ReactNode {
  if (sourceIds.length === 0) return text
  const segments = splitRefs(text, sourceIds)
  if (segments.length <= 1 && typeof segments[0] === 'string') return text

  const cleaned = segments.slice()
  for (let i = 0; i < cleaned.length; i++) {
    const seg = cleaned[i]
    if (!seg || !isParsedRef(seg)) continue
    const prev = cleaned[i - 1]
    const next = cleaned[i + 1]
    if (
      typeof prev === 'string' &&
      typeof next === 'string' &&
      prev.endsWith('`') &&
      next.startsWith('`')
    ) {
      cleaned[i - 1] = prev.slice(0, -1)
      cleaned[i + 1] = next.slice(1)
    }
  }

  let offset = 0
  return cleaned.map((seg) => {
    const key = `r@${offset}`
    if (typeof seg === 'string') {
      offset += seg.length
      return seg
    }
    offset += seg.ref.length
    return (
      <RefChip
        key={key}
        refString={seg.ref}
        active={false}
        onSelect={onSelectRef}
        className="message-inline-ref"
      />
    )
  })
}

export function UserMessage({
  message,
  sourceIds = [],
  streaming,
  onEdit,
  onSelectRef,
}: {
  message: MessageDto
  sourceIds?: readonly string[]
  streaming: boolean
  onEdit: (content: string) => void
  onSelectRef: (ref: string) => void
}) {
  const { context, text } = useMemo(() => splitContextPrompt(message.content), [message.content])
  const body = useMemo(
    () => renderUserText(text, sourceIds, onSelectRef),
    [text, sourceIds, onSelectRef],
  )
  const long = isLongPrompt(text)
  const [expanded, setExpanded] = useState(false)
  const collapsed = long && !expanded
  return (
    <Message from="user" className="message-row message-row--user">
      <div className="message-user-wrap">
        <MessageContent className="message-bubble message-bubble--user">
          {context.length > 0 && (
            <ul className="message-passages" aria-label="Attached context">
              {context.map((c) => (
                <li
                  key={`${c.kind ?? 'passage'}|${c.ref}|${c.quote ?? ''}`}
                  className="message-passage"
                >
                  {c.kind === 'tag' ? (
                    <span className="message-context-pill message-context-pill--tag mono">
                      <Hash size={11} aria-hidden="true" />
                      {c.label.replace(/^#/, '')}
                    </span>
                  ) : c.kind === 'explorer' ? (
                    <span className="message-context-pill" title={`Explorer ${c.ref}`}>
                      <Sparkles size={11} aria-hidden="true" />
                      {c.label}
                    </span>
                  ) : c.kind === 'tool' ? (
                    <span className="message-context-pill message-context-pill--tool">
                      <Wrench size={11} aria-hidden="true" />
                      {c.label}
                    </span>
                  ) : (
                    <RefChip
                      refString={c.ref}
                      label={isDirRef(c.ref) ? c.label || c.ref : undefined}
                      active={false}
                      onSelect={onSelectRef}
                    />
                  )}
                  {c.quote && <q className="message-passage-quote">{c.quote}</q>}
                </li>
              ))}
            </ul>
          )}
          <div className={collapsed ? 'message-user-text message-user-text--collapsed' : undefined}>
            {body}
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
