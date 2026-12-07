# Podcasts (Audio Overviews)

Shared tokens, layout, and conventions are in [ui.md](../ui.md).

Route: `#/n/:id/podcast/:podcastId`, rendered in the main pane beside the
companion panel.

## Audio overview dialog

Opened from the [Library](library.md)'s **+ Audio** button (bottom sheet below
820px). Lets the learner choose **Length** (Short ~4m, Standard ~8m, Deep ~14m),
**Hosts** voice pair (Easygoing, Breezy, Warm, Upbeat), **Sources** (when multiple sources exist), and an
optional focus prompt, then queues background generation via
`POST /api/notebooks/:id/podcasts` and opens `#/n/:id/podcast/:podcastId`. If
`GEMINI_API_KEY` or `ffmpeg` is missing on the server, an alert explains the
requirement and disables Generate.

## Player & Transcript

- **In progress (`queued`, `scripting`, `synthesizing`, `stitching`):** three-step
  stage indicator (`Writing script`, `Synthesizing voices (done/total)`,
  `Mastering audio`), progress bar, and **Cancel** button. Polls every 1.5s.
- **Ready:** play/pause, `-15s` / `+30s` skip buttons, seekable range scrubber
  backed by HTTP `Range` (`206 Partial Content`) streaming, `1x / 1.25x / 1.5x /
  2x` playback speed cycle, **Download MP3**, clickable chapter chips,
  collapsible **Details & sources** (provenance and models), and a
  speaker-attributed transcript (laughs and the other host's interjections in
  muted parentheses, pauses left out) with clickable citation chips that open in the
  Reader or File rail.
- **Persistent mini-player:** navigating to Chat or the Reader while an episode is
  loaded keeps audio playing via a slim bottom bar with play/pause, episode
  link, time readout, and close button.
- **Failed / cancelled:** error banner with **Retry** (reuses cached script and
  synthesized chunks), **Regenerate script**, and **Delete**.

## How an episode is made

1. **Draft.** The notebook's model reads the sources with the read-only tools and
   writes a grounded script (`podcasts/prompt.ts`, `podcasts/script.ts`).
2. **Rewrite.** A second, tool-free call turns the draft into speech: varied turn
   lengths, interruptions, fillers, laughs, pauses. Facts and citations carry over;
   if the rewrite fails or drops too much, the draft is used.
3. **Voices.** Gemini 3.8 TTS performs it in takes of up to about 3.5 minutes, cut at
   chapters and never just before a quick reaction (`podcasts/tts.ts`).
4. **Mastering.** `ffmpeg` joins the takes and applies one constant gain, which keeps
   the quiet and loud moments (`podcasts/audio.ts`).

Turn text carries its performance inline (`packages/shared/src/podcast-markup.ts`):
`<laugh>` or `<short pause>` at a point, and `|mhm|` for the other host reacting over
the speaker. Anything else in brackets is dropped so it's never read aloud. Older
models (`CORVUS_GEMINI_TTS_MODEL=gemini-2.5-…`) get the cues but not the overlaps.
