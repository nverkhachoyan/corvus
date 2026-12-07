import { shortRefLabel } from '@corvus/client/refs'
import { splitLead } from '../../lib/study.ts'
import { bookTarget } from './book.logic.ts'

/** Something to pin onto a book from chat: an answer's text or a built explorer. */
export type PinTarget = {
  title: string
  body: string
  /** The refs it cites; the ones into a book's sections are where it can go. */
  refs: readonly string[]
  explorerId: string | null
  threadId: string | null
}

/** A cited passage an aside can hang from. */
export type PinPlace = { bookId: string; ref: string; label: string }

const TITLE_MAX = 80

/** The cited refs that land in a book's chapter, once each, in the order they were cited. */
export function pinPlaces(refs: readonly string[], bookIds: ReadonlySet<string>): PinPlace[] {
  const places: PinPlace[] = []
  for (const ref of refs) {
    const target = bookTarget(ref, bookIds)
    if (!target?.chapter || places.some((p) => p.ref === ref)) continue
    const block = /#(b[0-9a-f]{6,})$/.exec(ref)?.[1]
    const name = shortRefLabel(block ? ref.slice(0, ref.lastIndexOf('#')) : ref)
    places.push({ bookId: target.bookId, ref, label: block ? `${name} ¶ ${block}` : name })
  }
  return places
}

/** A one-line title for an answer pinned as an aside: its opening sentence, kept short. */
export function answerTitle(markdown: string): string {
  const lead = splitLead(markdown).lead
  const sentence = /^(.+?[.!?])(?:\s|$)/.exec(lead)?.[1] ?? lead
  if (sentence.length <= TITLE_MAX) return sentence
  const cut = sentence.slice(0, TITLE_MAX - 1)
  const space = cut.lastIndexOf(' ')
  return `${(space > 40 ? cut.slice(0, space) : cut).trimEnd()}…`
}
