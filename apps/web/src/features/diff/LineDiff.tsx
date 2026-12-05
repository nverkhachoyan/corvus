import './line-diff.css'
import type { DiffLine } from './lineDiff.logic.ts'

/** Lines removed and added, with a little context; a sign in the gutter for each. */
export function LineDiff({ lines }: { lines: readonly DiffLine[] }) {
  if (lines.length === 0) return <p className="line-diff-none">No change.</p>
  return (
    <pre className="line-diff">
      {lines.map((l, k) => (
        // Lines repeat, so their place is their key.
        // biome-ignore lint/suspicious/noArrayIndexKey: a diff's lines have no other identity
        <span key={k} className="line-diff-line" data-kind={l.kind}>
          <span className="line-diff-sign" aria-hidden="true">
            {l.kind === 'add' ? '+' : l.kind === 'del' ? '−' : ' '}
          </span>
          {l.text || ' '}
          {'\n'}
        </span>
      ))}
    </pre>
  )
}
