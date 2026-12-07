/** Allowed Gemini 3.8 TTS cues mapped to their transcript display text (null = hidden). */
export const PODCAST_CUES = {
  laugh: 'laughs',
  chuckle: 'chuckles',
  giggle: 'giggles',
  snort: 'snorts',
  sigh: 'sighs',
  gasp: 'gasps',
  groan: 'groans',
  phew: null,
  pff: null,
  tsk: null,
  breath: null,
  exhales: null,
  'throat-clearing': null,
  'short pause': null,
  'long pause': null,
} as const satisfies Record<string, string | null>

export type PodcastCue = keyof typeof PODCAST_CUES

const CUE_ALIASES: Readonly<Record<string, PodcastCue>> = {
  laughs: 'laugh',
  laughing: 'laugh',
  laughter: 'laugh',
  chuckles: 'chuckle',
  chuckling: 'chuckle',
  snicker: 'chuckle',
  snickers: 'chuckle',
  giggles: 'giggle',
  snorts: 'snort',
  sighs: 'sigh',
  sighing: 'sigh',
  gasps: 'gasp',
  groans: 'groan',
  breathes: 'breath',
  inhales: 'breath',
  'deep breath': 'breath',
  exhale: 'exhales',
  'clears throat': 'throat-clearing',
  pause: 'short pause',
  pauses: 'short pause',
  beat: 'short pause',
}

function isCue(name: string): name is PodcastCue {
  return Object.hasOwn(PODCAST_CUES, name)
}

function toCue(raw: string): PodcastCue | null {
  const name = raw.trim().toLowerCase().replace(/\s+/g, ' ')
  if (isCue(name)) return name
  return Object.hasOwn(CUE_ALIASES, name) ? (CUE_ALIASES[name] ?? null) : null
}

function tidySpaces(text: string): string {
  return text
    .replace(/\s+/g, ' ')
    .replace(/ +([,.!?;:])/g, '$1')
    .trim()
}

/** Normalizes cues to `<cue>`, drops unknown directions/Markdown and unbalanced pipes. */
export function normalizeTurnText(text: string): string {
  let out = text
    .replace(/\*\*|__|`/g, '')
    .replace(/<\/[a-z][a-z -]*>/gi, '')
    .replace(/[<[]([a-z][a-z -]*)[>\]]/gi, (_match, name: string) => {
      const cue = toCue(name)
      return cue ? ` <${cue}> ` : ' '
    })
    .replace(/[(*]([a-z][a-z -]*)[)*]/gi, (match, name: string) => {
      const cue = toCue(name)
      return cue ? ` <${cue}> ` : match
    })
  const pipes = out.split('|').length - 1
  out =
    pipes % 2 === 0
      ? out.replace(/\|([^|]*)\|/g, (_match, aside: string) =>
          aside.trim() ? ` |${tidySpaces(aside)}| ` : ' ',
        )
      : out.replaceAll('|', ' ')
  return edgePausesToEllipsis(tidySpaces(out))
}

/** Leading pause tags are erratic or spoken aloud by Gemini TTS; an ellipsis gives a steady beat. */
function edgePausesToEllipsis(text: string): string {
  return text
    .replace(/^(?:<(?:short|long) pause>\s*)+(?:\.{2,}\s*)?/, '...')
    .replace(/(?:\s*<(?:short|long) pause>)+$/, '')
    .replace(/^\.+$/, '')
}

export type TurnSegment =
  | { type: 'speech'; text: string }
  | { type: 'cue'; cue: PodcastCue; text: string }
  | { type: 'aside'; text: string }

export function parseTurnText(text: string): TurnSegment[] {
  const segments: TurnSegment[] = []
  let last = 0
  for (const match of text.matchAll(/<([a-z][a-z -]*)>|\|([^|]+)\|/g)) {
    const aside = match[2]
    const cue = match[1] === undefined ? null : toCue(match[1])
    if (aside === undefined && cue === null) continue
    const before = text.slice(last, match.index)
    if (before.trim()) segments.push({ type: 'speech', text: before.trim() })
    if (aside !== undefined) segments.push({ type: 'aside', text: aside.trim() })
    else if (cue) segments.push({ type: 'cue', cue, text: match[0] })
    last = match.index + match[0].length
  }
  const rest = text.slice(last)
  if (rest.trim()) segments.push({ type: 'speech', text: rest.trim() })
  return segments
}

export function spokenText(text: string): string {
  return tidySpaces(
    parseTurnText(text)
      .filter((segment) => segment.type !== 'cue')
      .map((segment) => segment.text)
      .join(' '),
  )
}

/** Converts markup for pre-3.8 Gemini TTS: `[cue]` tags with overlapping `|aside|` segments removed. */
export function toLegacyTurnText(text: string): string {
  return tidySpaces(
    parseTurnText(text)
      .filter((segment) => segment.type !== 'aside')
      .map((segment) => (segment.type === 'cue' ? `[${segment.cue}]` : segment.text))
      .join(' '),
  )
}
