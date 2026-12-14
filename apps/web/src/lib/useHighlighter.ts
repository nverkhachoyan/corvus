import { useEffect, useMemo, useState } from 'react'
import {
  highlightCode,
  highlightCodeLines,
  highlighterReady,
  loadHighlighter,
} from './highlight.ts'

// Loads the language's grammars and re-renders once they are in. Until then, and if a download
// fails, callers render plain escaped text, so code stays readable.
function useHighlighterReady(language: string | null | undefined): boolean {
  const ready = highlighterReady(language)
  const [, setLoaded] = useState(0)
  useEffect(() => {
    if (ready) return
    let live = true
    loadHighlighter(language).then(
      () => {
        if (live) setLoaded((count) => count + 1)
      },
      () => {},
    )
    return () => {
      live = false
    }
  }, [language, ready])
  return ready
}

export function useHighlightedCode(code: string, language: string | null | undefined): string {
  const ready = useHighlighterReady(language)
  return useMemo(() => highlightCode(code, ready ? language : null), [code, language, ready])
}

export function useHighlightedLines(text: string, language: string | null | undefined): string[] {
  const ready = useHighlighterReady(language)
  return useMemo(() => highlightCodeLines(text, ready ? language : null), [text, language, ready])
}
