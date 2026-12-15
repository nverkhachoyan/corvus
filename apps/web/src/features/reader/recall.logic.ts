import {
  type BookTermDto,
  isShakyTerm,
  type RecallOutcome,
  type SectionRecallDto,
} from '@corvus/shared/books'

const DRAFT_PREFIX = 'corvus:recall:'

export function recallDraftKey(ref: string): string {
  return DRAFT_PREFIX + ref
}

export function hasRecall(text: string): boolean {
  return text.trim().length > 0
}

function quoteLines(text: string): string {
  return text
    .trim()
    .split('\n')
    .map((line) => (line.trim() ? `> ${line.trimEnd()}` : '>'))
    .join('\n')
}

const MAX_RECALL_TERMS = 12

/**
 * Names of the key terms introduced in the given section files: the ones muddled or missed when
 * last tested first, marked so, then the rest in the glossary's order.
 */
export function recallTerms(
  terms: readonly BookTermDto[] | undefined,
  files: readonly string[],
): string[] {
  const wanted = new Set(files)
  const here = (terms ?? []).filter((t) => wanted.has(t.file))
  return [
    ...here.filter(isShakyTerm).map((t) => `${t.term} (${t.grasp?.last} last time)`),
    ...here.filter((t) => !isShakyTerm(t)).map((t) => t.term),
  ]
}

function termsAsk(terms: readonly string[], scope: 'section' | 'chapter'): string[] {
  if (terms.length === 0) return []
  const shown = terms.slice(0, MAX_RECALL_TERMS)
  const more = terms.length > shown.length ? `, and ${terms.length - shown.length} more` : ''
  return [
    `Key terms this ${scope} introduces: ${shown.join(', ')}${more}. Say which of them I used correctly, which I muddled, and which I left out.`,
  ]
}

/** The chat message for a recall check; the section itself travels as a context chip. */
export function recallPrompt(
  text: string,
  peeked: boolean,
  lastGaps: string | null = null,
  terms: readonly string[] = [],
): string | null {
  if (!hasRecall(text)) return null
  const how = peeked
    ? 'I hid the text and wrote what I remember from this section, but I looked back at it once while writing.'
    : 'I hid the text and wrote what I remember from this section, without looking back.'
  const gaps = lastGaps?.trim()
  return [
    `Recall check. ${how}`,
    quoteLines(text),
    'Read the section, then check my recall against it: what I got right, the important ideas I left out (most important first), and anything I got wrong or muddled. Cite the paragraphs.',
    ...termsAsk(terms, 'section'),
    ...(gaps ? [`Last time I recalled it, I missed: ${gaps} Say whether I have it now.`] : []),
  ].join('\n\n')
}

export type SectionGaps = { title: string; gaps: string }

/** The chat message for a whole-chapter recall; every section travels as its own context chip. */
export function chapterRecallPrompt(
  text: string,
  peeked: boolean,
  lastGaps: readonly SectionGaps[] = [],
  terms: readonly string[] = [],
): string | null {
  if (!hasRecall(text)) return null
  const how = peeked
    ? 'I hid the chapter and wrote what I remember from it, but I looked back at it once while writing.'
    : 'I hid the chapter and wrote what I remember from it, without looking back.'
  const gaps = lastGaps.filter((g) => g.gaps.trim())
  return [
    `Chapter recall check. ${how}`,
    quoteLines(text),
    'Read the attached sections, then check my recall section by section: what I got right, the important ideas I left out (most important first), and anything I got wrong or muddled. Cite the paragraphs.',
    ...termsAsk(terms, 'chapter'),
    ...(gaps.length > 0
      ? [
          [
            'Last time I recalled these sections, I missed:',
            ...gaps.map((g) => `- ${g.title}: ${g.gaps.trim()}`),
            'Say whether I have them now.',
          ].join('\n'),
        ]
      : []),
  ].join('\n\n')
}

const DAY_MS = 24 * 60 * 60 * 1000

const OUTCOME_LABELS: Record<RecallOutcome, string> = {
  solid: 'Recalled well',
  partial: 'Recalled in part',
  shaky: 'Recall was shaky',
}

const OUTCOME_SENTENCES: Record<RecallOutcome, string> = {
  solid: 'you recalled it well',
  partial: 'you recalled part of it',
  shaky: 'it was hard to recall',
}

export type RecallStatus = { label: string; due: boolean }

/** A short line for a recalled section: due now, or its last verdict and when it comes back. */
export function recallStatus(recall: SectionRecallDto, nowMs: number = Date.now()): RecallStatus {
  const left = Date.parse(recall.dueAt) - nowMs
  if (left <= 0) return { label: 'Recall due', due: true }
  const days = Math.ceil(left / DAY_MS)
  const when = days === 1 ? 'again in a day' : `again in ${days} days`
  return { label: `${OUTCOME_LABELS[recall.outcome]} · ${when}`, due: false }
}

/** What the learner sees about their previous recall when they start a new one. */
export function lastRecallSentence(recall: SectionRecallDto): string {
  const looked = recall.peeked ? ', looking back at the text' : ''
  const missed = recall.gaps.trim() ? ` Missed: ${recall.gaps.trim()}` : ''
  return `Last time ${OUTCOME_SENTENCES[recall.outcome]}${looked}.${missed}`
}

/** How much of a chapter has been recalled before, for the chapter's Recall panel. */
export function chapterRecallSentence(
  sectionCount: number,
  recalls: readonly SectionRecallDto[],
  nowMs: number = Date.now(),
): string | null {
  if (recalls.length === 0) return null
  const due = recalls.filter((r) => Date.parse(r.dueAt) <= nowMs).length
  const done =
    recalls.length === sectionCount
      ? `You've recalled every section before`
      : `You've recalled ${recalls.length} of ${sectionCount} sections before`
  return due === 0 ? `${done}.` : `${done}; ${due} ${due === 1 ? 'is' : 'are'} due again.`
}
