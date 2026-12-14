import './warmup.css'
import type { SectionWarmupDto } from '@corvus/shared/books'
import { Lightbulb } from 'lucide-react'
import { useRef } from 'react'
import { Button } from '@/components/ui/button'

type Scope = 'section' | 'chapter'

export function WarmupInvite({
  asked,
  onStart,
  scope = 'section',
}: {
  asked: boolean
  onStart: () => void
  scope?: Scope
}) {
  return (
    <div className="warmup-invite">
      <p>
        {asked
          ? 'Corvus is writing warm-up questions in the chat. Guess at each one, then read.'
          : `New ${scope}. Guess at a few questions it answers before you read: even wrong guesses help the answers stick.`}
      </p>
      {!asked && (
        <Button type="button" variant="outline" onClick={onStart}>
          <Lightbulb size={15} aria-hidden="true" />
          <span>{scope === 'chapter' ? 'Warm up the chapter' : 'Warm up'}</span>
        </Button>
      )}
    </div>
  )
}

export function WarmupQuestions({ warmup }: { warmup: SectionWarmupDto }) {
  return (
    <details className="warmup" open>
      <summary>
        <Lightbulb size={15} aria-hidden="true" /> Read with these in mind
      </summary>
      <ol aria-label="Warm-up questions">
        {warmup.questions.map((question) => (
          <li key={question}>{question}</li>
        ))}
      </ol>
    </details>
  )
}

export function WarmupCheck({
  onCheck,
  scope = 'section',
}: {
  onCheck: () => void
  scope?: Scope
}) {
  return (
    <div className="recall-invite warmup-check">
      <p>
        {scope === 'chapter' ? 'Read the chapter? ' : 'Read it? '}See how your warm-up guesses held
        up.
      </p>
      <Button type="button" variant="outline" onClick={onCheck}>
        <Lightbulb size={15} aria-hidden="true" />
        <span>Check my warm-up</span>
      </Button>
    </div>
  )
}

/** The first non-null value seen for each key, so a section stays "new" while it is open. */
export function useFirstLook(key: string, value: boolean | null): boolean | null {
  const seen = useRef(new Map<string, boolean>())
  if (value !== null && !seen.current.has(key)) seen.current.set(key, value)
  return seen.current.get(key) ?? null
}
