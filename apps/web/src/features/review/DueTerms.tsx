import type { DueTermDto } from '@corvus/shared/books'
import { Sparkles } from 'lucide-react'
import { sendToChat } from '../../state/draft.ts'
import { drillLabel, dueTermsDrillPrompt } from '../reader/termsPanel.logic.ts'
import { dueTermMeta, showsBookTitles } from './dueRecalls.logic.ts'
import { StudySectionHead } from './StudyChrome.tsx'

/** Sends the drill on the due terms to the companion chat. */
export function drillDueTerms(items: readonly DueTermDto[]): void {
  sendToChat(dueTermsDrillPrompt(items).text, { send: true })
}

/** Shaky key terms due again. Only the term shows: the definition is what the drill asks for. */
export function DueTermList({
  items,
  title,
  asked,
  onDrill,
}: {
  items: readonly DueTermDto[]
  title: string
  asked: boolean
  /** Left out where the screen's own main button runs the drill. */
  onDrill?: () => void
}) {
  const showBook = showsBookTitles(items)
  return (
    <section className="study-review" aria-labelledby="study-terms-title">
      <StudySectionHead id="study-terms-title" title={title} drillPrompt={null}>
        {onDrill && (
          <button type="button" className="study-drill" disabled={asked} onClick={onDrill}>
            <Sparkles size={14} aria-hidden="true" />
            {asked ? 'Asked in chat' : drillLabel(items.length)}
          </button>
        )}
      </StudySectionHead>
      <ol className="study-review-list">
        {items.map((item) => (
          <li key={item.id} className="study-recall-item">
            <div className="study-recall-text">
              <p className="study-recall-title">{item.term}</p>
              <p className="study-slip-meta">{dueTermMeta(item, showBook)}</p>
            </div>
          </li>
        ))}
      </ol>
    </section>
  )
}
