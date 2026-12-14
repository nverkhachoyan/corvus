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

/** The chat message for a recall check; the section itself travels as a context chip. */
export function recallPrompt(text: string, peeked: boolean): string | null {
  if (!hasRecall(text)) return null
  const how = peeked
    ? 'I hid the text and wrote what I remember from this section, but I looked back at it once while writing.'
    : 'I hid the text and wrote what I remember from this section, without looking back.'
  return [
    `Recall check. ${how}`,
    quoteLines(text),
    'Read the section, then check my recall against it: what I got right, the important ideas I left out (most important first), and anything I got wrong or muddled. Cite the paragraphs.',
  ].join('\n\n')
}
