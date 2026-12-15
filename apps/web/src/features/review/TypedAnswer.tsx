import { MessageCircleQuestion, PencilLine } from 'lucide-react'
import { type KeyboardEvent, type ReactNode, useCallback, useId, useState } from 'react'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { sendToChat } from '../../state/draft.ts'
import { hasTyped } from './typedAnswer.logic.ts'

/** Answers typed this session, by card, so Undo or stepping back shows what was typed. */
export function useTypedAnswers() {
  const [typed, setTyped] = useState<Readonly<Record<string, string>>>({})
  const set = useCallback((key: string, text: string) => {
    setTyped((all) => ({ ...all, [key]: text }))
  }, [])
  const reset = useCallback(() => setTyped({}), [])
  return { typed, set, reset }
}

export function AnswerBox({
  value,
  onChange,
  onSubmit,
  inputRef,
  placeholder = 'Type it from memory, then press Enter',
  enterHint = 'Enter shows the answer.',
  maxLength,
}: {
  value: string
  onChange: (text: string) => void
  onSubmit: () => void
  inputRef?: (el: HTMLElement | null) => void
  placeholder?: string
  enterHint?: string
  maxLength?: number
}) {
  const id = useId()
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return
    event.preventDefault()
    onSubmit()
  }
  return (
    <div className="study-typed-box">
      <Label htmlFor={id} className="study-answer-label">
        Your answer
      </Label>
      <Textarea
        id={id}
        ref={inputRef}
        className="study-typed-input"
        rows={3}
        value={value}
        placeholder={placeholder}
        autoComplete="off"
        maxLength={maxLength}
        spellCheck={false}
        aria-describedby={`${id}-hint`}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={onKeyDown}
      />
      <p id={`${id}-hint`} className="sr-only">
        {enterHint} Shift and Enter starts a new line.
      </p>
    </div>
  )
}

export function TypedAnswerShown({
  value,
  comparePrompt,
  emptyLabel = 'No answer typed',
}: {
  value: string
  comparePrompt: string
  emptyLabel?: string
}) {
  const typed = hasTyped(value)
  return (
    <div className="study-typed">
      <span className="study-answer-label">Your answer</span>
      {typed ? (
        <p className="study-typed-text">{value.trim()}</p>
      ) : (
        <p className="study-typed-empty">{emptyLabel}</p>
      )}
      {typed && (
        <AskButton
          prompt={comparePrompt}
          label="Compare with Corvus"
          icon={<MessageCircleQuestion size={14} aria-hidden="true" />}
        />
      )}
    </div>
  )
}

export function AskButton({
  prompt,
  label,
  icon = <PencilLine size={14} aria-hidden="true" />,
}: {
  prompt: string
  label: string
  icon?: ReactNode
}) {
  const [asked, setAsked] = useState(false)
  return (
    <button
      type="button"
      className="study-drill study-ask"
      disabled={asked}
      onClick={() => {
        setAsked(true)
        sendToChat(prompt, { send: true })
      }}
    >
      {icon}
      {asked ? 'Asked in chat' : label}
    </button>
  )
}
