import './podcast.css'
import { describeScope } from '@corvus/client/artifacts'
import type { PodcastDto } from '@corvus/shared/podcasts'
import {
  ArrowLeft,
  ChevronDown,
  Download,
  Headphones,
  Loader2,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  Trash2,
} from 'lucide-react'
import { Fragment, useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { Progress } from '@/components/ui/progress'
import {
  useCancelPodcast,
  useDeletePodcast,
  usePodcast,
  useRetryPodcast,
} from '../../api/podcasts.ts'
import { queryErrorMessage } from '../../api/status.ts'
import { formatShortAge } from '../../lib/time.ts'
import { confirm } from '../../state/confirm.ts'
import { useLayoutStore } from '../../state/layout.ts'
import { usePodcastPlayerStore } from '../../state/podcastPlayer.ts'
import { leaveReview, navigate, useNotebookId } from '../../state/route.ts'
import { StateLine } from '../../ui/StateLine.tsx'
import { RefChip } from '../files/RefChip.tsx'
import { useOpenRef } from '../reader/useOpenRef.ts'
import {
  formatDuration,
  isPodcastRunning,
  nextPlaybackRate,
  progressFraction,
  transcriptSpans,
} from './podcast.logic.ts'

function speakerLabel(podcast: PodcastDto, speaker: 'Host1' | 'Host2'): string {
  return podcast.options.speakers.find((s) => s.speaker === speaker)?.name ?? speaker
}

export function PodcastView({ podcastId }: { podcastId: string }) {
  const notebookId = useNotebookId()
  const podcastQuery = usePodcast(podcastId)
  const cancelMutation = useCancelPodcast(podcastId)
  const retryMutation = useRetryPodcast(podcastId)
  const deleteMutation = useDeletePodcast()
  const openRef = useOpenRef()
  const activeRef = useLayoutStore((s) => s.fileRef)
  const [detailsOpen, setDetailsOpen] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)
  const [scrubTime, setScrubTime] = useState<number | null>(null)

  const activePodcastId = usePodcastPlayerStore((s) => s.podcastId)
  const playing = usePodcastPlayerStore((s) => s.playing)
  const currentTime = usePodcastPlayerStore((s) => s.currentTime)
  const playerDuration = usePodcastPlayerStore((s) => s.duration)
  const playbackRate = usePodcastPlayerStore((s) => s.playbackRate)
  const loadEpisode = usePodcastPlayerStore((s) => s.load)
  const togglePlay = usePodcastPlayerStore((s) => s.togglePlay)
  const seekTo = usePodcastPlayerStore((s) => s.seekTo)
  const setPlaybackRate = usePodcastPlayerStore((s) => s.setPlaybackRate)
  const stopPlayer = usePodcastPlayerStore((s) => s.stop)

  const podcast = podcastQuery.data ?? null

  useEffect(() => {
    if (
      podcast &&
      podcast.status === 'ready' &&
      podcast.audioUrl &&
      activePodcastId !== podcast.id
    ) {
      loadEpisode({
        podcastId: podcast.id,
        notebookId: podcast.notebookId,
        title: podcast.title,
        audioUrl: podcast.audioUrl,
        autoplay: false,
      })
    }
  }, [podcast, activePodcastId, loadEpisode])

  const goBack = () => {
    void leaveReview()
  }

  if (podcastQuery.error) {
    return (
      <section className="podcast-page" aria-label="Audio overview">
        <div className="podcast-col">
          <div className="podcast-head">
            <Button type="button" variant="ghost" size="sm" onClick={goBack}>
              <ArrowLeft size={16} aria-hidden="true" />
              <span>Back</span>
            </Button>
          </div>
          <StateLine error onRetry={() => void podcastQuery.refetch()}>
            {queryErrorMessage(podcastQuery.error, 'Failed to load podcast')}
          </StateLine>
        </div>
      </section>
    )
  }

  if (!podcast) {
    return (
      <section className="podcast-page" aria-label="Audio overview">
        <StateLine className="study-state">Loading…</StateLine>
      </section>
    )
  }

  const running = isPodcastRunning(podcast.status)
  const isLoadedHere = activePodcastId === podcast.id
  const effectiveDuration =
    (isLoadedHere && playerDuration > 0 ? playerDuration : podcast.durationSec) ?? 0
  const effectiveTime =
    scrubTime !== null
      ? scrubTime
      : isLoadedHere
        ? Math.min(currentTime, effectiveDuration || currentTime)
        : 0
  const isPlayingHere = isLoadedHere && playing

  const chapters = podcast.script?.chapters ?? []
  let activeChapterIdx = -1
  for (let i = 0; i < chapters.length; i++) {
    const start = chapters[i]?.startSec
    if (start !== undefined && effectiveTime >= start - 0.5) activeChapterIdx = i
  }
  const chapterByTurn = new Map(chapters.map((c) => [c.turnIndex, c]))

  async function handleDelete(): Promise<void> {
    if (!podcast) return
    const ok = await confirm({
      title: `Delete "${podcast.title}"?`,
      description: 'This will permanently delete this audio overview and its generated audio file.',
      confirmLabel: 'Delete',
      destructive: true,
    })
    if (!ok) return
    setActionError(null)
    try {
      if (activePodcastId === podcast.id) stopPlayer()
      await deleteMutation.mutateAsync(podcast.id)
      void leaveReview()
    } catch (err) {
      setActionError(queryErrorMessage(err, "Couldn't delete this audio overview."))
    }
  }

  async function handleRetry(regenerateScript = false): Promise<void> {
    setActionError(null)
    try {
      await retryMutation.mutateAsync(regenerateScript ? { regenerateScript: true } : {})
    } catch (err) {
      setActionError(queryErrorMessage(err, "Couldn't restart generation."))
    }
  }

  async function handleCancel(): Promise<void> {
    setActionError(null)
    try {
      await cancelMutation.mutateAsync()
    } catch (err) {
      setActionError(queryErrorMessage(err, "Couldn't cancel generation."))
    }
  }

  function handlePlayPause(): void {
    if (!podcast?.audioUrl) return
    if (!isLoadedHere) {
      loadEpisode({
        podcastId: podcast.id,
        notebookId: podcast.notebookId,
        title: podcast.title,
        audioUrl: podcast.audioUrl,
        autoplay: true,
      })
      return
    }
    togglePlay()
  }

  function handleSeek(seconds: number): void {
    if (!podcast?.audioUrl) return
    if (!isLoadedHere) {
      loadEpisode({
        podcastId: podcast.id,
        notebookId: podcast.notebookId,
        title: podcast.title,
        audioUrl: podcast.audioUrl,
        autoplay: true,
      })
    }
    seekTo(Math.max(0, Math.min(seconds, effectiveDuration || seconds)))
  }

  const stepState = (step: 'scripting' | 'synthesizing' | 'stitching') => {
    const order = ['queued', 'scripting', 'synthesizing', 'stitching', 'ready']
    const currentIdx = order.indexOf(podcast.status)
    const stepIdx = order.indexOf(step)
    if (currentIdx > stepIdx) return 'done'
    if (currentIdx === stepIdx) return 'active'
    return 'pending'
  }

  const staleCount = podcast.staleFiles
  const transcriptId = `podcast-transcript-${podcast.id}`

  return (
    <section className="podcast-page" aria-label="Audio overview">
      <div className="podcast-col">
        <header className="podcast-head">
          <Button type="button" variant="ghost" size="sm" onClick={goBack}>
            <ArrowLeft size={16} aria-hidden="true" />
            <span>Back</span>
          </Button>
          <div className="podcast-head-actions">
            {podcast.status === 'ready' && podcast.audioUrl && (
              <a
                href={`${podcast.audioUrl}?download=1`}
                download
                className="inline-flex items-center gap-1.5 rounded-md border border-[var(--line)] bg-[var(--surface)] px-2.5 py-1.5 text-sm font-medium text-[var(--ink)] hover:bg-[var(--surface-2)]"
              >
                <Download size={14} aria-hidden="true" />
                <span>Download MP3</span>
              </a>
            )}
            {(podcast.status === 'failed' || podcast.status === 'cancelled') && (
              <>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={retryMutation.isPending}
                  onClick={() => void handleRetry(false)}
                >
                  <RotateCcw size={14} aria-hidden="true" />
                  <span>Retry</span>
                </Button>
                {podcast.script && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={retryMutation.isPending}
                    onClick={() => void handleRetry(true)}
                  >
                    <span>Regenerate script</span>
                  </Button>
                )}
              </>
            )}
            <Button
              type="button"
              variant="ghost-destructive"
              size="sm"
              disabled={deleteMutation.isPending}
              onClick={() => void handleDelete()}
            >
              <Trash2 size={14} aria-hidden="true" />
              <span>Delete</span>
            </Button>
          </div>
        </header>

        <div className="podcast-title-block">
          <span className="podcast-kicker">
            <Headphones size={15} aria-hidden="true" />
            <span>Audio overview</span>
            {podcast.durationSec !== null && (
              <span className="tabular">· {formatDuration(podcast.durationSec)}</span>
            )}
            <span>· {formatShortAge(podcast.createdAt)}</span>
          </span>
          <h1 className="podcast-title">{podcast.title}</h1>
          {podcast.script?.summary && <p className="podcast-summary">{podcast.script.summary}</p>}
        </div>

        {actionError && <StateLine error>{actionError}</StateLine>}

        {running && (
          <div className="podcast-card" role="status" aria-live="polite">
            <div className="podcast-progress-head">
              <span className="podcast-stage-label">
                <Loader2 size={16} className="spin" aria-hidden="true" />
                <span>{podcast.stageDetail ?? 'Preparing…'}</span>
              </span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={cancelMutation.isPending}
                onClick={() => void handleCancel()}
              >
                Cancel
              </Button>
            </div>
            <Progress value={Math.round(progressFraction(podcast) * 100)} />
            <div className="podcast-steps">
              <div className="podcast-step" data-state={stepState('scripting')}>
                1. Writing script
              </div>
              <div className="podcast-step" data-state={stepState('synthesizing')}>
                2. Synthesizing voices
                {podcast.progressTotal > 0
                  ? ` (${podcast.progressDone}/${podcast.progressTotal})`
                  : ''}
              </div>
              <div className="podcast-step" data-state={stepState('stitching')}>
                3. Mastering audio
              </div>
            </div>
          </div>
        )}

        {(podcast.status === 'failed' || podcast.status === 'cancelled') && (
          <div className="podcast-error" role="alert">
            {podcast.error ??
              (podcast.status === 'cancelled' ? 'Generation was cancelled.' : 'Generation failed.')}
          </div>
        )}

        {podcast.status === 'ready' && podcast.audioUrl && (
          <div className="podcast-card" aria-details={podcast.script ? transcriptId : undefined}>
            <div className="podcast-player-controls">
              <Button
                type="button"
                variant="default"
                className="podcast-play-btn"
                aria-label={isPlayingHere ? 'Pause audio' : 'Play audio'}
                onClick={handlePlayPause}
              >
                {isPlayingHere ? (
                  <Pause size={18} aria-hidden="true" />
                ) : (
                  <Play size={18} aria-hidden="true" />
                )}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                aria-label="Rewind 15 seconds"
                onClick={() => handleSeek(effectiveTime - 15)}
              >
                <RotateCcw size={14} aria-hidden="true" />
                <span>15s</span>
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                aria-label="Forward 30 seconds"
                onClick={() => handleSeek(effectiveTime + 30)}
              >
                <RotateCw size={14} aria-hidden="true" />
                <span>30s</span>
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="tabular ml-auto"
                aria-label={`Playback speed ${playbackRate}x`}
                onClick={() => setPlaybackRate(nextPlaybackRate(playbackRate))}
              >
                {playbackRate}x
              </Button>
            </div>

            <div className="podcast-seek-row">
              <span className="podcast-time tabular">{formatDuration(effectiveTime)}</span>
              <input
                type="range"
                className="podcast-seek-input"
                aria-label="Seek audio position"
                min={0}
                max={effectiveDuration || 1}
                step={0.5}
                value={effectiveTime}
                aria-valuetext={`${formatDuration(effectiveTime)} of ${formatDuration(effectiveDuration)}`}
                onInput={(e) => setScrubTime(Number(e.currentTarget.value))}
                onChange={(e) => {
                  const next = Number(e.target.value)
                  setScrubTime(null)
                  handleSeek(next)
                }}
                onPointerUp={(e) => {
                  if (scrubTime !== null) {
                    const next = Number(e.currentTarget.value)
                    setScrubTime(null)
                    handleSeek(next)
                  }
                }}
              />
              <span className="podcast-time podcast-time--end tabular">
                {formatDuration(effectiveDuration)}
              </span>
            </div>

            {chapters.length > 0 && (
              <nav className="podcast-chapters" aria-label="Chapters">
                {chapters.map((chapter, idx) => (
                  <button
                    key={`${chapter.turnIndex}-${chapter.title}`}
                    type="button"
                    className="podcast-chapter-chip"
                    data-active={idx === activeChapterIdx ? 'true' : undefined}
                    aria-current={idx === activeChapterIdx ? 'true' : undefined}
                    disabled={chapter.startSec === undefined}
                    onClick={() => {
                      if (chapter.startSec !== undefined) handleSeek(chapter.startSec)
                    }}
                  >
                    <span>{chapter.title}</span>
                    {chapter.startSec !== undefined && (
                      <span className="podcast-chapter-time tabular">
                        {formatDuration(chapter.startSec)}
                      </span>
                    )}
                  </button>
                ))}
              </nav>
            )}
          </div>
        )}

        {staleCount > 0 && (
          <div className="podcast-stale-note">
            <strong>Sources changed:</strong> {staleCount} cited file
            {staleCount === 1 ? '' : 's'} changed since this episode was generated.
          </div>
        )}

        <Collapsible open={detailsOpen} onOpenChange={setDetailsOpen}>
          <CollapsibleTrigger
            render={
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="gap-1.5 text-[var(--ink-2)]"
              />
            }
          >
            <ChevronDown
              size={14}
              aria-hidden="true"
              style={{ transform: detailsOpen ? 'rotate(180deg)' : undefined }}
            />
            <span>Details & sources ({podcast.provenance.length})</span>
          </CollapsibleTrigger>
          <CollapsibleContent>
            <div className="podcast-card mt-2 text-sm text-[var(--ink-2)]">
              <div>
                <strong>Scope:</strong> {describeScope(podcast.scope)} · {podcast.options.length}
              </div>
              <div>
                <strong>Hosts:</strong>{' '}
                {podcast.options.speakers.map((s) => `${s.name} (${s.voice})`).join(' & ')}
              </div>
              {podcast.model && (
                <div>
                  <strong>Script model:</strong> {podcast.model}
                </div>
              )}
              {podcast.ttsModel && (
                <div>
                  <strong>TTS model:</strong> {podcast.ttsModel}
                </div>
              )}
              {podcast.provenance.length > 0 && (
                <div className="podcast-cites">
                  {podcast.provenance.map((p) => {
                    const ref = `${p.sourceId}:${p.path}`
                    return (
                      <RefChip
                        key={ref}
                        refString={ref}
                        active={activeRef === ref}
                        className={
                          p.missing ? 'ref-chip--missing' : p.stale ? 'ref-chip--stale' : undefined
                        }
                        onSelect={openRef}
                      />
                    )
                  })}
                </div>
              )}
            </div>
          </CollapsibleContent>
        </Collapsible>

        {podcast.script && (
          <section id={transcriptId} className="podcast-transcript" aria-label="Transcript">
            <h2 className="section-label">Transcript</h2>
            <ol className="podcast-transcript-list">
              {(() => {
                const seen = new Map<string, number>()
                return podcast.script.turns.map((turn, turnIdx) => {
                  const base = `${turn.speaker}:${turn.text.slice(0, 40)}`
                  const count = (seen.get(base) ?? 0) + 1
                  seen.set(base, count)
                  const chapter = chapterByTurn.get(turnIdx)
                  return (
                    <Fragment key={`${base}:${count}`}>
                      {chapter && (
                        <li className="podcast-transcript-chapter">
                          <span>{chapter.title}</span>
                          {chapter.startSec !== undefined && (
                            <button
                              type="button"
                              className="podcast-transcript-jump tabular"
                              onClick={() => {
                                if (chapter.startSec !== undefined) handleSeek(chapter.startSec)
                              }}
                            >
                              {formatDuration(chapter.startSec)}
                            </button>
                          )}
                        </li>
                      )}
                      <li className="podcast-turn">
                        <div className="podcast-turn-head">
                          <span className="podcast-speaker" data-speaker={turn.speaker}>
                            {speakerLabel(podcast, turn.speaker)}
                          </span>
                        </div>
                        <p className="podcast-turn-text">
                          {transcriptSpans(turn.text).map((span, i) => (
                            // biome-ignore lint/suspicious/noArrayIndexKey: a turn's spans never change
                            <Fragment key={i}>
                              {i > 0 && ' '}
                              {span.quiet ? (
                                <span className="podcast-aside">{span.text}</span>
                              ) : (
                                span.text
                              )}
                            </Fragment>
                          ))}
                        </p>
                        {turn.citations && turn.citations.length > 0 && (
                          <div className="podcast-cites">
                            {turn.citations.map((ref) => (
                              <RefChip
                                key={ref}
                                refString={ref}
                                active={activeRef === ref}
                                onSelect={openRef}
                              />
                            ))}
                          </div>
                        )}
                      </li>
                    </Fragment>
                  )
                })
              })()}
            </ol>
          </section>
        )}

        {podcast.threadId && notebookId === podcast.notebookId && (
          <div>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => navigate({ view: 'chat', threadId: podcast.threadId })}
            >
              Open source chat
            </Button>
          </div>
        )}
      </div>
    </section>
  )
}
