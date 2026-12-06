import { create } from 'zustand'

type PodcastPlayerState = {
  podcastId: string | null
  notebookId: string | null
  title: string
  audioUrl: string | null
  playing: boolean
  currentTime: number
  duration: number
  playbackRate: number
  /** Incremented when UI asks the singleton audio element to seek. */
  seekRequest: { time: number; seq: number } | null
  load: (episode: {
    podcastId: string
    notebookId: string
    title: string
    audioUrl: string
    autoplay?: boolean
  }) => void
  setPlaying: (playing: boolean) => void
  togglePlay: () => void
  setTime: (currentTime: number, duration?: number) => void
  seekTo: (time: number) => void
  setPlaybackRate: (rate: number) => void
  stop: () => void
}

const INITIAL = {
  podcastId: null as string | null,
  notebookId: null as string | null,
  title: '',
  audioUrl: null as string | null,
  playing: false,
  currentTime: 0,
  duration: 0,
  playbackRate: 1,
  seekRequest: null as { time: number; seq: number } | null,
}

export const usePodcastPlayerStore = create<PodcastPlayerState>()((set) => ({
  ...INITIAL,
  load: ({ podcastId, notebookId, title, audioUrl, autoplay = true }) =>
    set((s) =>
      s.podcastId === podcastId && s.audioUrl === audioUrl
        ? { title, playing: autoplay ? true : s.playing }
        : {
            podcastId,
            notebookId,
            title,
            audioUrl,
            playing: autoplay,
            currentTime: 0,
            duration: 0,
            seekRequest: null,
          },
    ),
  setPlaying: (playing) => set({ playing }),
  togglePlay: () => set((s) => ({ playing: !s.playing })),
  setTime: (currentTime, duration) =>
    set((s) => ({
      currentTime,
      duration: duration !== undefined && Number.isFinite(duration) ? duration : s.duration,
    })),
  seekTo: (time) =>
    set((s) => ({
      currentTime: Math.max(0, time),
      seekRequest: { time: Math.max(0, time), seq: (s.seekRequest?.seq ?? 0) + 1 },
    })),
  setPlaybackRate: (playbackRate) => set({ playbackRate }),
  stop: () => set(INITIAL),
}))

export function resetPodcastPlayerStore(): void {
  usePodcastPlayerStore.setState(INITIAL)
}
