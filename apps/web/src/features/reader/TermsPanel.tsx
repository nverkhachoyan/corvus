import './terms-panel.css'
import { isShakyTerm } from '@corvus/shared/books'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useBook, useBookTerms } from '../../api/books.ts'
import { queryErrorMessage } from '../../api/status.ts'
import { sendToChat } from '../../state/draft.ts'
import { useRoute } from '../../state/route.ts'
import { StateLine } from '../../ui/StateLine.tsx'
import { findTermsPrompt, termRef } from './keyTerms.logic.ts'
import {
  confirmingLabel,
  drillLabel,
  glossaryCount,
  glossaryGroups,
  shakyLabel,
  shakyToggleLabel,
  termDrillPrompt,
} from './termsPanel.logic.ts'
import { useOpenRef } from './useOpenRef.ts'

/** The whole book's key terms beside the Reader, with a filter and a drill on them. */
export function TermsPanel({ bookId }: { bookId: string }) {
  const query = useBookTerms(bookId)
  const book = useBook(bookId).data
  const route = useRoute()
  const openRef = useOpenRef()
  const [filter, setFilter] = useState('')
  const [onlyShaky, setOnlyShaky] = useState(false)

  const reading =
    route.view === 'book' && route.bookId === bookId
      ? (route.chapter ?? book?.chapters[0]?.id ?? null)
      : null
  const chapter = book?.chapters.find((c) => c.id === reading)

  if (query.error) {
    return (
      <StateLine className="notes-state" error onRetry={() => void query.refetch()}>
        {queryErrorMessage(query.error, 'Couldn’t load the key terms')}
      </StateLine>
    )
  }
  if (query.isPending || !book) {
    return <StateLine className="notes-state">Loading key terms…</StateLine>
  }
  const all = query.data
  if (all.length === 0) {
    const find = () => {
      if (!chapter) return
      const { text, files } = findTermsPrompt(chapter, [])
      const titles = new Map(chapter.sections.map((s) => [s.file, s.title]))
      sendToChat(text, {
        send: true,
        context: (files.length > 0 ? files : [chapter.front]).map((file) => ({
          ref: `${book.id}:${file}`,
          label: titles.get(file) ?? chapter.title,
          quote: null,
          kind: 'section' as const,
        })),
      })
    }
    return (
      <div className="terms terms-empty">
        <p>No key terms saved for this book yet.</p>
        {chapter && (
          <Button type="button" variant="outline" size="sm" onClick={find}>
            Find key terms in {chapter.title}
          </Button>
        )}
      </div>
    )
  }

  const shakyCount = all.filter(isShakyTerm).length
  const shakyOn = onlyShaky && shakyCount > 0
  const filtered = filter.trim() !== '' || shakyOn
  const groups = glossaryGroups(book, all, filter, reading, shakyOn)
  const shown = groups.flatMap((g) => g.terms)
  return (
    <div className="terms">
      <div className="terms-head">
        <Input
          type="search"
          value={filter}
          placeholder="Filter terms"
          aria-label="Filter key terms"
          onChange={(event) => setFilter(event.target.value)}
        />
        <div className="terms-bar">
          <span className="terms-count" aria-live="polite">
            {glossaryCount(all.length, shown.length, filtered)}
          </span>
          {shakyCount > 0 && (
            <Button
              type="button"
              variant={shakyOn ? 'secondary' : 'ghost'}
              size="sm"
              aria-pressed={shakyOn}
              onClick={() => setOnlyShaky(!shakyOn)}
            >
              {shakyToggleLabel(shakyCount)}
            </Button>
          )}
          {shown.length > 0 && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => sendToChat(termDrillPrompt(book.id, shown).text, { send: true })}
            >
              {drillLabel(shown.length)}
            </Button>
          )}
        </div>
      </div>
      {groups.length === 0 ? (
        <p className="terms-none">
          {filter.trim()
            ? `No key term matches “${filter.trim()}”.`
            : 'No shaky key terms right now.'}
        </p>
      ) : (
        groups.map((group) => (
          <section key={group.chapter} className="terms-group" aria-label={group.title}>
            <h3 className="terms-chapter">
              {group.title}
              {group.current && <span className="terms-here">Reading</span>}
            </h3>
            <ul className="terms-list">
              {group.terms.map((t) => {
                const shaky = shakyLabel(t)
                const confirming = confirmingLabel(t)
                return (
                  <li key={t.id}>
                    <button
                      type="button"
                      className="terms-item"
                      onClick={() => openRef(termRef(book.id, t))}
                    >
                      <span className="terms-term">
                        {t.term}
                        {shaky && <span className="terms-shaky">{shaky}</span>}
                        {confirming && <span className="terms-confirming">{confirming}</span>}
                      </span>
                      <span className="terms-definition">{t.definition}</span>
                      {t.section && <span className="terms-section">{t.section}</span>}
                    </button>
                  </li>
                )
              })}
            </ul>
          </section>
        ))
      )}
    </div>
  )
}
