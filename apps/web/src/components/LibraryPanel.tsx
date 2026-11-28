import type { ArtifactKind, ArtifactSummaryDto } from '@corvus/shared'
import { Layers, ListChecks, Trash2 } from 'lucide-react'
import { describeScope, formatScore, KIND_LABEL } from '../lib/artifacts.ts'
import { formatShortAge } from '../lib/time.ts'
import { Hint } from './Hint.tsx'

type LibraryPanelProps = {
  artifacts: readonly ArtifactSummaryDto[]
  loading: boolean
  error: string | null
  /** The artifact being reviewed, if any. */
  activeArtifactId: string | null
  onOpen: (artifactId: string) => void
  onDelete: (artifact: ArtifactSummaryDto) => void
  /** Opens the Generate dialog for a kind. */
  onOpenTool: (kind: ArtifactKind) => void
}

const TOOLS = [
  { kind: 'quiz', label: 'Quiz', hint: 'Multiple choice, graded', Icon: ListChecks },
  { kind: 'flashcards', label: 'Flashcards', hint: 'Front and back, one at a time', Icon: Layers },
] as const

const KIND_ICON = { quiz: ListChecks, flashcards: Layers } as const

function describeItems(artifact: ArtifactSummaryDto): string {
  if (artifact.kind === 'flashcards') return `${artifact.itemCount} cards`
  const score = artifact.attemptCount > 0 ? formatScore(artifact.lastScore) : 'not taken'
  return `${artifact.itemCount} questions · ${score}`
}

function ArtifactRow({
  artifact,
  active,
  onOpen,
  onDelete,
}: {
  artifact: ArtifactSummaryDto
  active: boolean
  onOpen: (artifactId: string) => void
  onDelete: (artifact: ArtifactSummaryDto) => void
}) {
  const Icon = KIND_ICON[artifact.kind]
  return (
    <li className={active ? 'lib-row lib-row--active' : 'lib-row'}>
      <button
        type="button"
        className="lib-row-main"
        aria-current={active ? 'page' : undefined}
        title={`${artifact.title}\n${describeScope(artifact.scope)}`}
        onClick={() => onOpen(artifact.id)}
      >
        <span className="lib-row-icon" aria-hidden="true">
          <Icon size={15} />
        </span>
        <span className="lib-row-title">{artifact.title}</span>
        <span className="lib-row-meta mono tabular">
          <span className="sr-only">{KIND_LABEL[artifact.kind]}: </span>
          {describeItems(artifact)} · {formatShortAge(artifact.createdAt)}
        </span>
      </button>
      <Hint label="Delete" side="left">
        <button
          type="button"
          className="btn btn--ghost btn--icon btn--danger-hover lib-row-delete"
          aria-label={`Delete ${artifact.title}`}
          onClick={() => onDelete(artifact)}
        >
          <Trash2 size={13} aria-hidden="true" />
        </button>
      </Hint>
    </li>
  )
}

export function LibraryPanel({
  artifacts,
  loading,
  error,
  activeArtifactId,
  onOpen,
  onDelete,
  onOpenTool,
}: LibraryPanelProps) {
  const sorted = [...artifacts].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))

  return (
    <div className="library-panel">
      <div className="lib-tools">
        <div className="lib-tool-grid">
          {TOOLS.map(({ kind, label, hint, Icon }) => (
            <button
              key={kind}
              type="button"
              className="lib-tool"
              aria-haspopup="dialog"
              onClick={() => onOpenTool(kind)}
            >
              <span className="lib-tool-icon" aria-hidden="true">
                <Icon size={16} />
              </span>
              <span className="lib-tool-text">
                <span className="lib-tool-label">{label}</span>
                <span className="lib-tool-hint">{hint}</span>
              </span>
            </button>
          ))}
        </div>
      </div>
      <div className="library-panel-scroll">
        {error && (
          <div className="inline-alert inline-alert--error" role="alert">
            {error}
          </div>
        )}
        {loading && artifacts.length === 0 ? (
          <p className="panel-state mono" role="status">
            Loading library…
          </p>
        ) : artifacts.length === 0 ? (
          <div className="library-empty">
            <p className="label-mono">LIBRARY</p>
            <p>
              Quizzes and flashcard decks land here. Pick a tool above, or ask in chat (“quiz me on
              this week’s work”).
            </p>
          </div>
        ) : (
          <ul className="lib-list" aria-label="Quizzes and decks, newest first">
            {sorted.map((a) => (
              <ArtifactRow
                key={a.id}
                artifact={a}
                active={a.id === activeArtifactId}
                onOpen={onOpen}
                onDelete={onDelete}
              />
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}
