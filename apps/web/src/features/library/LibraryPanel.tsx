import type { ArtifactKind, ArtifactSummaryDto, ExplorerSummaryDto } from '@corvus/shared'
import { Layers, ListChecks, Plus, SlidersHorizontal, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { describeScope, formatScore, KIND_LABEL } from '../../lib/artifacts.ts'
import { formatShortAge } from '../../lib/time.ts'
import { Hint } from '../../ui/Hint.tsx'
import { StateLine } from '../../ui/StateLine.tsx'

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
  onRetry: () => void
  /** Saved built explorers (ADR-0015), newest first. */
  explorers: readonly ExplorerSummaryDto[]
  onOpenExplorer: (explorerId: string) => void
  onDeleteExplorer: (explorer: ExplorerSummaryDto) => void
}

const TOOLS = [
  { kind: 'quiz', label: 'Quiz' },
  { kind: 'flashcards', label: 'Flashcards' },
] as const

const KIND_ICON = { quiz: ListChecks, flashcards: Layers } as const

function describeItems(artifact: ArtifactSummaryDto): string {
  if (artifact.kind === 'flashcards') {
    const known =
      artifact.attemptCount > 0
        ? ` · knew ${formatScore(artifact.lastScore, artifact.itemCount)}`
        : ''
    return `${artifact.itemCount} cards${known}`
  }
  const score =
    artifact.attemptCount > 0 ? formatScore(artifact.lastScore, artifact.itemCount) : 'not taken'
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
  const staleFiles = artifact.staleFiles ?? 0
  return (
    <li className={active ? 'lib-row lib-row--active' : 'lib-row'}>
      <button
        type="button"
        className="lib-row-main"
        aria-current={active ? 'page' : undefined}
        title={`${artifact.title}\n${describeScope(artifact.scope)}${staleFiles > 0 ? `\n${staleFiles} cited file${staleFiles === 1 ? '' : 's'} changed since generation` : ''}`}
        onClick={() => onOpen(artifact.id)}
      >
        <span className="lib-row-icon" data-kind={artifact.kind} aria-hidden="true">
          <Icon size={15} />
        </span>
        <span className="lib-row-title">{artifact.title}</span>
        <span className="lib-row-meta tabular">
          <span className="sr-only">{KIND_LABEL[artifact.kind]}: </span>
          {describeItems(artifact)} · {formatShortAge(artifact.createdAt)}
          {staleFiles > 0 && <span className="lib-row-stale">· sources changed</span>}
        </span>
      </button>
      <Hint label="Delete" side="left">
        <Button
          type="button"
          variant="ghost-destructive"
          size="icon-sm"
          className="lib-row-delete"
          aria-label={`Delete ${artifact.title}`}
          onClick={() => onDelete(artifact)}
        >
          <Trash2 size={13} aria-hidden="true" />
        </Button>
      </Hint>
    </li>
  )
}

function describePins(explorer: ExplorerSummaryDto): string {
  const [first] = explorer.pins
  if (!first) return 'not pinned'
  const name = first.file.split('/').at(-1) ?? first.file
  return explorer.pins.length === 1
    ? `pinned under ${name}`
    : `pinned in ${explorer.pins.length} places`
}

function ExplorerRow({
  explorer,
  onOpen,
  onDelete,
}: {
  explorer: ExplorerSummaryDto
  onOpen: (explorerId: string) => void
  onDelete: (explorer: ExplorerSummaryDto) => void
}) {
  return (
    <li className="lib-row">
      <button
        type="button"
        className="lib-row-main"
        title={explorer.title}
        onClick={() => onOpen(explorer.id)}
      >
        <span className="lib-row-icon" data-kind="explorer" aria-hidden="true">
          <SlidersHorizontal size={15} />
        </span>
        <span className="lib-row-title">{explorer.title}</span>
        <span className="lib-row-meta tabular">
          <span className="sr-only">Explorer: </span>
          {describePins(explorer)} · {formatShortAge(explorer.createdAt)}
        </span>
      </button>
      <Hint label="Delete" side="left">
        <Button
          type="button"
          variant="ghost-destructive"
          size="icon-sm"
          className="lib-row-delete"
          aria-label={`Delete ${explorer.title}`}
          onClick={() => onDelete(explorer)}
        >
          <Trash2 size={13} aria-hidden="true" />
        </Button>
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
  onRetry,
  explorers,
  onOpenExplorer,
  onDeleteExplorer,
}: LibraryPanelProps) {
  const sorted = [...artifacts].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))

  return (
    <div className="library-panel">
      <div className="lib-tools">
        {TOOLS.map(({ kind, label }) => (
          <Button
            key={kind}
            type="button"
            variant="outline"
            className="lib-new"
            data-kind={kind}
            aria-haspopup="dialog"
            aria-label={`New ${label.toLowerCase()}`}
            onClick={() => onOpenTool(kind)}
          >
            <Plus size={14} aria-hidden="true" />
            <span>{label}</span>
          </Button>
        ))}
      </div>
      <div className="library-panel-scroll">
        {error && artifacts.length === 0 ? (
          <StateLine className="library-state" error onRetry={onRetry}>
            {error}
          </StateLine>
        ) : loading && artifacts.length === 0 ? (
          <StateLine className="library-state">Loading library…</StateLine>
        ) : artifacts.length === 0 && explorers.length === 0 ? (
          <StateLine className="library-state">
            Your quizzes, decks and explorers will show up here.
          </StateLine>
        ) : (
          <>
            {error && (
              <StateLine className="library-state" error>
                {error}
              </StateLine>
            )}
            {sorted.length > 0 && (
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
            {explorers.length > 0 && (
              <section className="lib-section" aria-labelledby="lib-explorers">
                <h3 id="lib-explorers" className="lib-section-title">
                  Explorers
                </h3>
                <ul className="lib-list" aria-label="Explorers, newest first">
                  {explorers.map((e) => (
                    <ExplorerRow
                      key={e.id}
                      explorer={e}
                      onOpen={onOpenExplorer}
                      onDelete={onDeleteExplorer}
                    />
                  ))}
                </ul>
              </section>
            )}
          </>
        )}
      </div>
    </div>
  )
}
