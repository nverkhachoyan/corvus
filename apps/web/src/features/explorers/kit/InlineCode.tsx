import { Fragment } from 'react'
import { codeSpans } from './inlineCode.logic.ts'

/** Text with `backticked` spans set as code, for explorer data written as plain strings. */
export function InlineCode({ text }: { text: string }) {
  return codeSpans(text).map((span) =>
    span.code ? (
      <code key={span.start}>{span.text}</code>
    ) : (
      <Fragment key={span.start}>{span.text}</Fragment>
    ),
  )
}
