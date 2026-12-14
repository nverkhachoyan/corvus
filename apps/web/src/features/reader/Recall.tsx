import './recall.css'
import type { SectionRecallDto } from '@corvus/shared/books'
import { Brain, Eye, EyeOff } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { readStored, removeStored, writeStored } from '../../lib/storage.ts'
import {
  hasRecall,
  lastRecallSentence,
  type RecallStatus,
  recallDraftKey,
  recallPrompt,
} from './recall.logic.ts'

export function RecallPanel({
  sectionRef,
  title,
  textShown,
  peeked,
  last,
  onToggleText,
  onClose,
  onSend,
}: {
  sectionRef: string
  title: string
  last?: SectionRecallDto
  textShown: boolean
  peeked: boolean
  onToggleText: () => void
  onClose: () => void
  onSend: (prompt: string) => void
}) {
  const key = recallDraftKey(sectionRef)
  const [text, setText] = useState(() => readStored(key) ?? '')
  const boxRef = useRef<HTMLTextAreaElement | null>(null)

  useEffect(() => {
    boxRef.current?.focus()
  }, [])

  function change(next: string): void {
    setText(next)
    if (hasRecall(next)) writeStored(key, next)
    else removeStored(key)
  }

  function send(): void {
    const prompt = recallPrompt(text, peeked, last?.gaps ?? null)
    if (!prompt) return
    removeStored(key)
    onSend(prompt)
  }

  return (
    <section className="recall" aria-label={`Recall ${title}`}>
      <div className="recall-head">
        <h2 className="recall-title">
          <Brain size={16} aria-hidden="true" /> What do you remember?
        </h2>
        <Button type="button" variant="ghost" size="sm" onClick={onToggleText}>
          {textShown ? (
            <EyeOff size={14} aria-hidden="true" />
          ) : (
            <Eye size={14} aria-hidden="true" />
          )}
          <span>{textShown ? 'Hide the text' : 'Show the text'}</span>
        </Button>
      </div>
      <p className="recall-hint">
        Write the main ideas of this section in your own words, without looking back. Corvus then
        checks them against the text and points out what you missed.
      </p>
      {last && (
        <p className="recall-last">
          {lastRecallSentence(last)}
          {last.gaps && <> Missed: {last.gaps}</>}
        </p>
      )}
      <Textarea
        ref={boxRef}
        className="recall-box"
        aria-label="What you remember"
        placeholder="The section explains…"
        value={text}
        onChange={(e) => change(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
            e.preventDefault()
            send()
          }
        }}
      />
      <div className="recall-foot">
        {peeked && (
          <span className="recall-peeked">You looked at the text; the check will say so.</span>
        )}
        <Button type="button" variant="ghost" onClick={onClose}>
          Close
        </Button>
        <Button type="button" disabled={!hasRecall(text)} onClick={send}>
          Check with Corvus
        </Button>
      </div>
    </section>
  )
}

export function RecallInvite({
  status,
  onOpen,
}: {
  status: RecallStatus | null
  onOpen: () => void
}) {
  return (
    <div className="recall-invite" data-due={status?.due ? 'true' : undefined}>
      <p>
        {status?.due
          ? 'Time to recall this section again: hide the text and see what you still remember.'
          : status
            ? `${status.label}. Hide the text whenever you want to try again.`
            : 'Before you move on, hide the text and see what you remember.'}
      </p>
      <Button type="button" variant="outline" onClick={onOpen}>
        <Brain size={15} aria-hidden="true" />
        <span>Recall this section</span>
      </Button>
    </div>
  )
}
