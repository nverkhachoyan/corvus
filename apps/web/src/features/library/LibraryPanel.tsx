import { describeScope, formatScore, KIND_LABEL } from '@corvus/client/artifacts'
import type { ArtifactKind, ArtifactSummaryDto } from '@corvus/shared/artifacts'
import type { ExplorerSummaryDto } from '@corvus/shared/explorers'
import type { PodcastSummaryDto } from '@corvus/shared/podcasts'
import {
  CalendarClock,
  Headphones,
  Layers,
  ListChecks,
  Loader2,
  Plus,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { formatShortAge } from '../../lib/time.ts'
import { Hint } from '../../ui/Hint.tsx'
import { StateLine } from '../../ui/StateLine.tsx'
import { describePodcastRow, isPodcastRunning } from '../podcasts/podcast.logic.ts'
import { dailyReviewMeta } from '../review/dueRecalls.logic.ts'

type LibraryPanelProps = {
  artifacts: readonly ArtifactSummaryDto[]
  loading: boolean
  error: string | null
  /** The artifact being reviewed, if any. */
  activeArtifactId: string | null
  /** Whether the daily due queue view is currently open. */
  activeDueQueue?: boolean
  onOpen: (artifactId: string) => void
  onOpenDueQueue?: () => void
  /** Book sections due for recall, shown with due cards on the Daily review row. */
  dueRecallCount?: number
  dueTermCount?: number
  /** Sections reading plans still have for today; Daily review lists them. */
  readingTodayCount?: number
  onDelete: (artifact: ArtifactSummaryDto) => void
  /** Opens the Generate dialog for a kind. */
  onOpenTool: (kind: ArtifactKind) => void
  onRetry: () => void
  /** Saved built explorers, newest first. */
  explorers: readonly ExplorerSummaryDto[]
  onOpenExplorer: (explorerId: string) => void
  onDeleteExplorer: (explorer: ExplorerSummaryDto) => void
  podcasts?: readonly PodcastSummaryDto[]
  activePodcastId?: string | null
  onOpenPodcast?: (podcastId: string) => void
  onDeletePodcast?: (podcast: PodcastSummaryDto) => void
  onOpenAudio?: () => void
}

const TOOLS = [
  { kind: 'quiz', label: 'Quiz' },
  { kind: 'flashcards', label: 'Flashcards' },
] as const

const KIND_ICON = { quiz: ListChecks, flashcards: Layers } as const

function describeItems(artifact: ArtifactSummaryDto): string {
  if (artifact.kind === 'flashcards') {
    const due = (artifact.dueCount ?? 0) > 0 ? ` · ${artifact.dueCount} due` : ''
    const known =
      artifact.attemptCount > 0
        ? ` · knew ${formatScore(artifact.lastScore, artifact.itemCount)}`
        : ''
    return `${artifact.itemCount} cards${due}${known}`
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

function PodcastRow({
  podcast,
  active,
  onOpen,
  onDelete,
}: {
  podcast: PodcastSummaryDto
  active: boolean
  onOpen: (podcastId: string) => void
  onDelete?: (podcast: PodcastSummaryDto) => void
}) {
  const running = isPodcastRunning(podcast.status)
  return (
    <li className={active ? 'lib-row lib-row--active' : 'lib-row'}>
      <button
        type="button"
        className="lib-row-main"
        aria-current={active ? 'page' : undefined}
        title={`${podcast.title}\n${describeScope(podcast.scope)}`}
        onClick={() => onOpen(podcast.id)}
      >
        <span className="lib-row-icon" data-kind="podcast" aria-hidden="true">
          {running ? <Loader2 size={15} className="spin" /> : <Headphones size={15} />}
        </span>
        <span className="lib-row-title">{podcast.title}</span>
        <span className="lib-row-meta tabular">
          <span className="sr-only">Podcast: </span>
          {describePodcastRow(podcast)}
          {podcast.staleFiles > 0 && <span className="lib-row-stale">· sources changed</span>}
        </span>
      </button>
      {onDelete && (
        <Hint label="Delete" side="left">
          <Button
            type="button"
            variant="ghost-destructive"
            size="icon-sm"
            className="lib-row-delete"
            aria-label={`Delete ${podcast.title}`}
            onClick={() => onDelete(podcast)}
          >
            <Trash2 size={13} aria-hidden="true" />
          </Button>
        </Hint>
      )}
    </li>
  )
}

export function LibraryPanel({
  artifacts,
  loading,
  error,
  activeArtifactId,
  activeDueQueue = false,
  onOpen,
  onOpenDueQueue,
  dueRecallCount = 0,
  dueTermCount = 0,
  readingTodayCount = 0,
  onDelete,
  onOpenTool,
  onRetry,
  explorers,
  onOpenExplorer,
  onDeleteExplorer,
  podcasts = [],
  activePodcastId = null,
  onOpenPodcast,
  onDeletePodcast,
  onOpenAudio,
}: LibraryPanelProps) {
  const sorted = [...artifacts].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
  const decks = artifacts.filter((a) => a.kind === 'flashcards')
  const totalDue = decks.reduce((sum, d) => sum + (d.dueCount ?? 0), 0)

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
        {onOpenAudio && (
          <Button
            type="button"
            variant="outline"
            className="lib-new"
            data-kind="podcast"
            aria-haspopup="dialog"
            aria-label="New audio overview"
            onClick={onOpenAudio}
          >
            <Plus size={14} aria-hidden="true" />
            <span>Audio</span>
          </Button>
        )}
      </div>
      <div className="library-panel-scroll">
        {(decks.length > 0 || dueRecallCount > 0 || dueTermCount > 0 || readingTodayCount > 0) &&
          onOpenDueQueue && (
            <button
              type="button"
              className={activeDueQueue ? 'lib-due lib-due--active' : 'lib-due'}
              aria-current={activeDueQueue ? 'page' : undefined}
              onClick={onOpenDueQueue}
            >
              <span className="lib-row-icon" data-kind="flashcards" aria-hidden="true">
                <CalendarClock size={15} />
              </span>
              <span className="lib-due-text">
                <span className="lib-row-title">Daily review</span>
                <span className="lib-row-meta tabular">
                  {dailyReviewMeta(totalDue, dueRecallCount, readingTodayCount, dueTermCount)}
                </span>
              </span>
            </button>
          )}
        {error && artifacts.length === 0 ? (
          <StateLine className="library-state" error onRetry={onRetry}>
            {error}
          </StateLine>
        ) : loading && artifacts.length === 0 ? (
          <StateLine className="library-state">Loading library…</StateLine>
        ) : artifacts.length === 0 && explorers.length === 0 && podcasts.length === 0 ? (
          <StateLine className="library-state">
            Your quizzes, decks, podcasts and explorers will show up here.
          </StateLine>
        ) : (
          <>
            {error && (
              <StateLine className="library-state" error>
                {error}
              </StateLine>
            )}
            {podcasts.length > 0 && onOpenPodcast && (
              <section className="lib-section" aria-labelledby="lib-podcasts">
                <h3 id="lib-podcasts" className="lib-section-title">
                  Audio overviews
                </h3>
                <ul className="lib-list" aria-label="Audio overviews, newest first">
                  {podcasts.map((p) => (
                    <PodcastRow
                      key={p.id}
                      podcast={p}
                      active={p.id === activePodcastId}
                      onOpen={onOpenPodcast}
                      onDelete={onDeletePodcast}
                    />
                  ))}
                </ul>
              </section>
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
