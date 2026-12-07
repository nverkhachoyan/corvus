import type { ModelBrand } from '@corvus/client/models'
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  ListChecks,
  Pencil,
  Pin,
  RotateCw,
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { MessageAction, MessageActions } from '@/components/ai-elements/message'
import { copyToClipboard } from '../../lib/clipboard.ts'
import { BrandIcon } from '../../ui/BrandIcon.tsx'

/** Which model wrote an answer: its brand mark and "Opus 5.5 · high". */
export type ModelTag = { brand: ModelBrand | null; label: string }

/** Which of several answers to one question is shown (Regenerate keeps each version). */
export type AnswerVersions = { index: number; count: number; onSelect: (index: number) => void }

/** "‹ 2 / 3 ›": steps through an answer's versions; always visible, unlike the actions. */
function VersionPager({ index, count, onSelect }: AnswerVersions) {
  return (
    <fieldset className="answer-versions" aria-label="Answer versions">
      <button
        type="button"
        className="answer-versions-step"
        aria-label="Previous version"
        disabled={index === 0}
        onClick={() => onSelect(index - 1)}
      >
        <ChevronLeft size={14} aria-hidden="true" />
      </button>
      <span className="answer-versions-count tabular" aria-live="polite">
        {index + 1} / {count}
      </span>
      <button
        type="button"
        className="answer-versions-step"
        aria-label="Next version"
        disabled={index === count - 1}
        onClick={() => onSelect(index + 1)}
      >
        <ChevronRight size={14} aria-hidden="true" />
      </button>
    </fieldset>
  )
}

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
    <MessageAction
      tooltip={copied ? 'Copied' : label}
      label={copied ? 'Copied' : label}
      className="msg-action-btn"
      onClick={() => void handleClick()}
    >
      {copied ? <Check size={12} aria-hidden="true" /> : <Copy size={12} aria-hidden="true" />}
    </MessageAction>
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
    <MessageActions className="message-actions message-actions--user">
      <CopyActionButton text={content} label="Copy prompt" />
      <MessageAction
        tooltip="Edit in composer"
        label="Edit prompt in composer"
        className="msg-action-btn"
        disabled={streaming}
        onClick={onEdit}
      >
        <Pencil size={12} aria-hidden="true" />
      </MessageAction>
    </MessageActions>
  )
}

export function AssistantMessageActions({
  content,
  citedRefs,
  prevUserPrompt,
  modelTag,
  streaming,
  versions = null,
  onQuizCited,
  onPin,
  onRegenerate,
}: {
  content: string
  citedRefs: readonly string[]
  prevUserPrompt: string | null
  modelTag: ModelTag | null
  streaming: boolean
  versions?: AnswerVersions | null
  onQuizCited: (refsText: string) => void
  /** Pins the answer onto a book passage it cites; null when it cites none. */
  onPin: (() => void) | null
  onRegenerate: (prompt: string) => void
}) {
  return (
    <div className="message-footer">
      {versions && <VersionPager {...versions} />}
      <MessageActions className="message-actions">
        {content.length > 0 && <CopyActionButton text={content} label="Copy response" />}
        {citedRefs.length > 0 && (
          <MessageAction
            tooltip="Quiz on cited refs"
            label="Quiz on cited refs"
            size="xs"
            className="msg-action-btn msg-action-btn--labeled"
            onClick={() => onQuizCited(citedRefs.slice(0, 6).join(', '))}
          >
            <ListChecks size={12} aria-hidden="true" />
            <span>Quiz</span>
          </MessageAction>
        )}
        {onPin && (
          <MessageAction
            tooltip="Pin to the book passage it cites"
            label="Pin answer to book"
            size="xs"
            className="msg-action-btn msg-action-btn--labeled"
            onClick={onPin}
          >
            <Pin size={12} aria-hidden="true" />
            <span>Pin</span>
          </MessageAction>
        )}
        {prevUserPrompt && (
          <MessageAction
            tooltip="Regenerate response"
            label="Regenerate response"
            className="msg-action-btn"
            disabled={streaming}
            onClick={() => onRegenerate(prevUserPrompt)}
          >
            <RotateCw size={12} aria-hidden="true" />
          </MessageAction>
        )}
        {modelTag && (
          <span className="message-model-tag">
            {modelTag.brand && <BrandIcon brand={modelTag.brand} size={12} />}
            {modelTag.label}
          </span>
        )}
      </MessageActions>
    </div>
  )
}
