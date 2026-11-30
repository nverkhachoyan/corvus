import './aside.css'
import type { AsideDto } from '@corvus/shared'
import { ChevronRight } from 'lucide-react'
import { useAsidesStore } from '../../state/asides.ts'
import { Markdown } from '../../ui/Markdown.tsx'
import { ExplorerMount } from '../explorers/ExplorerMount.tsx'

/**
 * Corvus's addition to a passage of the book (ADR-0013): a quiet row under its block, labelled
 * Corvus so it never reads as the author's text. Opened, it shows its note, its outside sources
 * and, when it has one, an explorer set to the passage's values.
 */
export function Aside({
  aside,
  sourceIds,
  onCite,
}: {
  aside: AsideDto
  sourceIds: readonly string[]
  /** A ref in the note: opens in the citation sheet, so the reader keeps their place. */
  onCite: (ref: string) => void
}) {
  const open = useAsidesStore((s) => s.open.has(aside.id))
  const toggle = useAsidesStore((s) => s.toggle)
  const bodyId = `aside-${aside.id}`

  return (
    <aside className="aside" data-kind={aside.kind} data-open={open ? 'true' : undefined}>
      <button
        type="button"
        className="aside-row"
        aria-expanded={open}
        aria-controls={bodyId}
        onClick={() => toggle(aside.id)}
      >
        <ChevronRight size={14} aria-hidden="true" className="aside-chevron" />
        <span className="aside-label">Corvus</span>
        <span className="aside-title">{aside.title}</span>
        {aside.kind === 'update' && <span className="aside-tag">newer than the book</span>}
        {aside.stale && <span className="aside-tag aside-tag--stale">passage changed</span>}
      </button>
      {open && (
        <div className="aside-body" id={bodyId}>
          {aside.stale && (
            <p className="aside-stale">
              {aside.missing
                ? 'The passage this was written for is no longer in the book.'
                : 'The book’s passage has changed since this was written.'}
            </p>
          )}
          <Markdown
            content={aside.body}
            sourceIds={sourceIds}
            activeRef={null}
            onSelectRef={onCite}
          />
          {aside.outside.length > 0 && (
            <ul className="aside-sources">
              {aside.outside.map((o) => (
                <li key={o.url}>
                  <a href={o.url} target="_blank" rel="noreferrer">
                    {o.title}
                  </a>
                  {o.by ? `, ${o.by}` : ''}
                </li>
              ))}
            </ul>
          )}
          {aside.explorer && (
            <div className="aside-explorer">
              <p className="aside-sentence">{aside.explorer.sentence}</p>
              <ExplorerMount name={aside.explorer.name} preset={aside.explorer.preset} />
            </div>
          )}
        </div>
      )}
    </aside>
  )
}

/** The asides that hang from one block, in the order they were written. */
export function AsideList({
  asides,
  sourceIds,
  onCite,
}: {
  asides: readonly AsideDto[]
  sourceIds: readonly string[]
  onCite: (ref: string) => void
}) {
  if (asides.length === 0) return null
  return (
    <div className="aside-list">
      {asides.map((aside) => (
        <Aside key={aside.id} aside={aside} sourceIds={sourceIds} onCite={onCite} />
      ))}
    </div>
  )
}
