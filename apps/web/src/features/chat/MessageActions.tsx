import { Check, Copy, ListChecks, Pencil, Pin, RotateCw } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { copyToClipboard } from '../../lib/clipboard.ts'
import { Hint } from '../../ui/Hint.tsx'

export function CopyActionButton({
  text,
  label = 'Copy message',
}: {
  text: string
  label?: string
}) {
  const [copied, setCopied] = useState(false)
  const timerRef = useRef<number | null>(null)

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current)
    }
  }, [])

  async function handleClick(): Promise<void> {
    if (!(await copyToClipboard(text))) return
    setCopied(true)
    if (timerRef.current !== null) window.clearTimeout(timerRef.current)
    timerRef.current = window.setTimeout(() => setCopied(false), 1500)
  }

  return (
    <Hint label={copied ? 'Copied' : label} side="top">
      <button
        type="button"
        className="msg-action-btn"
        aria-label={copied ? 'Copied' : label}
        onClick={() => void handleClick()}
      >
        {copied ? <Check size={12} aria-hidden="true" /> : <Copy size={12} aria-hidden="true" />}
      </button>
    </Hint>
  )
}

export function UserMessageActions({
  content,
  streaming,
  onEdit,
}: {
  content: string
  streaming: boolean
  onEdit: () => void
}) {
  return (
    <div className="message-actions message-actions--user">
      <CopyActionButton text={content} label="Copy prompt" />
      <Hint label="Edit in composer" side="top">
        <button
          type="button"
          className="msg-action-btn"
          aria-label="Edit prompt in composer"
          disabled={streaming}
          onClick={onEdit}
        >
          <Pencil size={12} aria-hidden="true" />
        </button>
      </Hint>
    </div>
  )
}

export function AssistantMessageActions({
  content,
  citedRefs,
  prevUserPrompt,
  modelTag,
  streaming,
  onQuizCited,
  onPin,
  onRegenerate,
}: {
  content: string
  citedRefs: readonly string[]
  prevUserPrompt: string | null
  modelTag: string | null
  streaming: boolean
  onQuizCited: (refsText: string) => void
  /** Pins the answer onto a book passage it cites; null when it cites none. */
  onPin: (() => void) | null
  onRegenerate: (prompt: string) => void
}) {
  return (
    <div className="message-footer">
      <div className="message-actions">
        {content.length > 0 && <CopyActionButton text={content} label="Copy response" />}
        {citedRefs.length > 0 && (
          <Hint label="Quiz on cited refs" side="top">
            <button
              type="button"
              className="msg-action-btn msg-action-btn--labeled"
              aria-label="Quiz on cited refs"
              onClick={() => onQuizCited(citedRefs.slice(0, 6).join(', '))}
            >
              <ListChecks size={12} aria-hidden="true" />
              <span>Quiz</span>
            </button>
          </Hint>
        )}
        {onPin && (
          <Hint label="Pin to the book passage it cites" side="top">
            <button
              type="button"
              className="msg-action-btn msg-action-btn--labeled"
              aria-label="Pin answer to book"
              onClick={onPin}
            >
              <Pin size={12} aria-hidden="true" />
              <span>Pin</span>
            </button>
          </Hint>
        )}
        {prevUserPrompt && (
          <Hint label="Regenerate response" side="top">
            <button
              type="button"
              className="msg-action-btn"
              aria-label="Regenerate response"
              disabled={streaming}
              onClick={() => onRegenerate(prevUserPrompt)}
            >
              <RotateCw size={12} aria-hidden="true" />
            </button>
          </Hint>
        )}
        {modelTag && <span className="message-model-tag">{modelTag}</span>}
      </div>
    </div>
  )
}
