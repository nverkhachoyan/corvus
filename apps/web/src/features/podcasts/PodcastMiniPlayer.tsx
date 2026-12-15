import './podcast.css'
import { Headphones, Pause, Play, X } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { Button } from '@/components/ui/button'
import { usePodcastPlayerStore } from '../../state/podcastPlayer.ts'
import { navigate, useRoute } from '../../state/route.ts'
import { formatDuration } from './podcast.logic.ts'

/**
 * Owns the singleton `<audio>` element for smooth playback across routes and displays
 * a compact mini-player bar whenever the learner leaves the full PodcastView.
 */
export function PodcastMiniPlayer() {
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const route = useRoute()

  const podcastId = usePodcastPlayerStore((s) => s.podcastId)
  const notebookId = usePodcastPlayerStore((s) => s.notebookId)
  const title = usePodcastPlayerStore((s) => s.title)
  const audioUrl = usePodcastPlayerStore((s) => s.audioUrl)
  const playing = usePodcastPlayerStore((s) => s.playing)
  const currentTime = usePodcastPlayerStore((s) => s.currentTime)
  const duration = usePodcastPlayerStore((s) => s.duration)
  const playbackRate = usePodcastPlayerStore((s) => s.playbackRate)
  const seekRequest = usePodcastPlayerStore((s) => s.seekRequest)
  const setPlaying = usePodcastPlayerStore((s) => s.setPlaying)
  const setTime = usePodcastPlayerStore((s) => s.setTime)
  const togglePlay = usePodcastPlayerStore((s) => s.togglePlay)
  const stop = usePodcastPlayerStore((s) => s.stop)

  useEffect(() => {
    const audio = audioRef.current
    if (!audio) return
    audio.playbackRate = playbackRate
  }, [playbackRate])

  useEffect(() => {
    const audio = audioRef.current
    if (!audio || !seekRequest) return
    if (Number.isFinite(seekRequest.time)) {
      audio.currentTime = seekRequest.time
    }
  }, [seekRequest])

  useEffect(() => {
    const audio = audioRef.current
    if (!audio || !audioUrl) return
    if (playing) {
      void audio.play().catch(() => {
        setPlaying(false)
      })
    } else {
      audio.pause()
    }
  }, [playing, audioUrl, setPlaying])

  if (!podcastId || !audioUrl) return null

  const onPodcastPage = route.view === 'podcast' && route.podcastId === podcastId

  return (
    <>
      {/* biome-ignore lint/a11y/useMediaCaption: Verbatim transcript is rendered in PodcastView */}
      <audio
        ref={audioRef}
        src={audioUrl}
        preload="metadata"
        onLoadedMetadata={(e) => setTime(e.currentTarget.currentTime, e.currentTarget.duration)}
        onTimeUpdate={(e) => setTime(e.currentTarget.currentTime, e.currentTarget.duration)}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => setPlaying(false)}
      />
      {!onPodcastPage && (
        <aside className="podcast-mini" aria-label="Audio overview player">
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={playing ? 'Pause audio' : 'Play audio'}
            onClick={togglePlay}
          >
            {playing ? (
              <Pause size={15} aria-hidden="true" />
            ) : (
              <Play size={15} aria-hidden="true" />
            )}
          </Button>
          <button
            type="button"
            className="podcast-mini-link"
            onClick={() => {
              if (notebookId) void navigate({ view: 'podcast', podcastId }, { notebookId })
              else void navigate({ view: 'podcast', podcastId })
            }}
          >
            <Headphones size={15} aria-hidden="true" />
            <span className="podcast-mini-title">{title}</span>
          </button>
          <span className="podcast-mini-time tabular">
            {formatDuration(currentTime)}
            {duration > 0 ? ` / ${formatDuration(duration)}` : ''}
          </span>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label="Close mini-player"
            onClick={stop}
          >
            <X size={14} aria-hidden="true" />
          </Button>
        </aside>
      )}
    </>
  )
}
