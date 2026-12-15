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
import { usePodcastPlayerStore } from '../../state/podcastPlayer.ts'
import { navigate, useNotebookId } from '../../state/route.ts'
import { StateLine } from '../../ui/StateLine.tsx'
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
  const [detailsOpen, setDetailsOpen] = useState(false)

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

  const goBack = () => navigate({ view: 'chat', threadId: null })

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
  const effectiveTime = isLoadedHere ? Math.min(currentTime, effectiveDuration || currentTime) : 0
  const isPlayingHere = isLoadedHere && playing

  async function handleDelete(): Promise<void> {
    if (!podcast) return
    const ok = await confirm({
      title: `Delete "${podcast.title}"?`,
      description: 'This will permanently delete this audio overview and its generated audio file.',
      confirmLabel: 'Delete',
      destructive: true,
    })
    if (!ok) return
    if (activePodcastId === podcast.id) stopPlayer()
    await deleteMutation.mutateAsync(podcast.id)
    void navigate({ view: 'chat', threadId: null })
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
                  onClick={() => void retryMutation.mutateAsync({})}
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
                    onClick={() => void retryMutation.mutateAsync({ regenerateScript: true })}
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
                onClick={() => void cancelMutation.mutateAsync()}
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
                onChange={(e) => handleSeek(Number(e.target.value))}
              />
              <span className="podcast-time podcast-time--end tabular">
                {formatDuration(effectiveDuration)}
              </span>
            </div>

            {podcast.script && podcast.script.chapters.length > 0 && (
              <nav className="podcast-chapters" aria-label="Chapters">
                {podcast.script.chapters.map((chapter) => (
                  <button
                    key={`${chapter.turnIndex}-${chapter.title}`}
                    type="button"
                    className="podcast-chapter-chip"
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
          <div className="gen-dialog-note">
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
                <ul className="m-0 list-disc pl-5">
                  {podcast.provenance.map((p) => (
                    <li key={`${p.sourceId}:${p.path}`}>
                      <span className="mono">
                        {p.sourceId}:{p.path}
                      </span>
                      {p.missing ? ' (missing)' : p.stale ? ' (changed)' : ''}
                    </li>
                  ))}
                </ul>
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
                return podcast.script.turns.map((turn) => {
                  const base = `${turn.speaker}:${turn.text.slice(0, 40)}`
                  const count = (seen.get(base) ?? 0) + 1
                  seen.set(base, count)
                  return (
                    <li key={`${base}:${count}`} className="podcast-turn">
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
                            <button
                              key={ref}
                              type="button"
                              className="podcast-cite-chip"
                              onClick={() => openRef(ref)}
                            >
                              {ref}
                            </button>
                          ))}
                        </div>
                      )}
                    </li>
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
