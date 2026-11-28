import type { ArtifactKind, FileDto } from '@corvus/shared'
import { Check, Copy, Layers, ListChecks } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { getFile } from '../api.ts'
import { Hint } from './Hint.tsx'

type FilePanelProps = {
  refString: string
  /** Opens the Generate dialog for a quiz or flashcards on this ref. */
  onGenerate: (kind: ArtifactKind, ref: string) => void
}

type NumberedLine = {
  number: number
  text: string
}

function toNumberedLines(text: string): NumberedLine[] {
  if (text.length === 0) return []
  const trimmed = text.endsWith('\n') ? text.slice(0, -1) : text
  const rawLines = trimmed.split('\n')
  const result: NumberedLine[] = []
  for (let i = 0; i < rawLines.length; i += 1) {
    result.push({ number: i + 1, text: rawLines[i] ?? '' })
  }
  return result
}

export function FilePanel({ refString, onGenerate }: FilePanelProps) {
  const [file, setFile] = useState<FileDto | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle')
  const firstHighlightedRef = useRef<HTMLDivElement | null>(null)
  const copyTimeoutRef = useRef<number | null>(null)

  useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    setError(null)

    getFile(refString, controller.signal)
      .then((dto) => {
        setFile(dto)
        setLoading(false)
      })
      .catch((err: unknown) => {
        if (err instanceof DOMException && err.name === 'AbortError') return
        setFile(null)
        setError(err instanceof Error ? err.message : 'Failed to load file')
        setLoading(false)
      })

    return () => controller.abort()
  }, [refString])

  useEffect(() => {
    return () => {
      if (copyTimeoutRef.current !== null) {
        window.clearTimeout(copyTimeoutRef.current)
      }
    }
  }, [])

  const lines = useMemo(() => (file ? toNumberedLines(file.text) : []), [file])
  const rangeStart = file?.range?.start ?? null
  const rangeEnd = file?.range?.end ?? null

  useEffect(() => {
    if (!loading && file && rangeStart !== null && firstHighlightedRef.current) {
      const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
      firstHighlightedRef.current.scrollIntoView({
        block: 'center',
        behavior: reducedMotion ? 'auto' : 'smooth',
      })
    }
  }, [loading, file, rangeStart])

  async function handleCopyRef(): Promise<void> {
    const toCopy = file?.ref ?? refString
    let ok = false
    try {
      await navigator.clipboard.writeText(toCopy)
      ok = true
    } catch {
      // Fallback for non-secure HTTP contexts (e.g. Tailscale IP).
      try {
        const temp = document.createElement('textarea')
        temp.value = toCopy
        temp.setAttribute('readonly', '')
        temp.style.position = 'fixed'
        temp.style.opacity = '0'
        document.body.appendChild(temp)
        temp.select()
        ok = document.execCommand('copy')
        temp.remove()
      } catch {
        ok = false
      }
    }
    setCopyState(ok ? 'copied' : 'failed')
    if (copyTimeoutRef.current !== null) {
      window.clearTimeout(copyTimeoutRef.current)
    }
    copyTimeoutRef.current = window.setTimeout(() => setCopyState('idle'), 1600)
  }

  const breadcrumbSegments = useMemo(() => {
    if (file) {
      return [file.sourceId, ...file.path.split('/').filter((s) => s.length > 0)]
    }
    const colonIdx = refString.indexOf(':')
    if (colonIdx === -1) return [refString]
    const sourceId = refString.slice(0, colonIdx)
    const pathOnly = refString.slice(colonIdx + 1).split('#')[0] ?? ''
    return [sourceId, ...pathOnly.split('/').filter((s) => s.length > 0)]
  }, [file, refString])

  return (
    <section className="file-panel" aria-label="File viewer">
      <span className="sr-only" aria-live="polite" aria-atomic="true">
        {copyState === 'copied'
          ? 'Ref copied to clipboard'
          : copyState === 'failed'
            ? 'Could not copy ref'
            : ''}
      </span>
      <header className="file-panel-header">
        <div className="file-panel-meta">
          {/* Drawn in reverse with row-reverse, so a long path loses its leading folders, not the file name. */}
          <nav
            className="file-breadcrumb mono"
            aria-label="File path"
            title={breadcrumbSegments.join(' / ')}
          >
            <span className="sr-only">{breadcrumbSegments.join(' / ')}</span>
            {breadcrumbSegments
              .map((segment, idx) => {
                const segKey = `${breadcrumbSegments.slice(0, idx + 1).join('/')}`
                const isLast = idx === breadcrumbSegments.length - 1
                return (
                  <span
                    key={segKey}
                    className={
                      isLast
                        ? 'file-breadcrumb-part file-breadcrumb-part--leaf'
                        : 'file-breadcrumb-part'
                    }
                    aria-hidden="true"
                  >
                    {idx > 0 && <span className="file-breadcrumb-sep">/</span>}
                    <span className={isLast ? 'file-breadcrumb-leaf' : undefined}>{segment}</span>
                  </span>
                )
              })
              .reverse()}
          </nav>
          <div className="file-panel-ref mono tabular" title={file?.ref ?? refString}>
            {file?.ref ?? refString}
            {file ? ` · ${file.totalLines} lines` : ''}
          </div>
        </div>

        <div className="file-panel-actions">
          <Hint label="Make a quiz on these lines" side="bottom">
            <button
              type="button"
              className="btn btn--ghost btn--icon-text"
              aria-label="Make a quiz on these lines"
              onClick={() => onGenerate('quiz', file?.ref ?? refString)}
            >
              <ListChecks size={14} aria-hidden="true" />
              <span>Quiz</span>
            </button>
          </Hint>
          <Hint label="Make flashcards on these lines" side="bottom">
            <button
              type="button"
              className="btn btn--ghost btn--icon-text"
              aria-label="Make flashcards on these lines"
              onClick={() => onGenerate('flashcards', file?.ref ?? refString)}
            >
              <Layers size={14} aria-hidden="true" />
              <span>Cards</span>
            </button>
          </Hint>
          <Hint label="Copy ref" side="bottom" align="end">
            <button
              type="button"
              className="btn btn--ghost btn--icon-text"
              onClick={handleCopyRef}
              aria-label={
                copyState === 'copied'
                  ? 'Ref copied'
                  : copyState === 'failed'
                    ? 'Copy failed'
                    : 'Copy ref'
              }
            >
              {copyState === 'copied' ? (
                <Check size={14} aria-hidden="true" />
              ) : (
                <Copy size={14} aria-hidden="true" />
              )}
              <span>
                {copyState === 'copied'
                  ? 'Copied'
                  : copyState === 'failed'
                    ? 'Copy failed'
                    : 'Copy ref'}
              </span>
            </button>
          </Hint>
        </div>
      </header>

      <div className="file-panel-body">
        {loading && (
          <div className="panel-state mono" role="status">
            Loading {refString}…
          </div>
        )}

        {!loading && error && (
          <div className="panel-state panel-state--error" role="alert">
            <p className="panel-error-title">Could not load file</p>
            <p className="panel-error-detail mono">{error}</p>
          </div>
        )}

        {!loading && !error && file && (
          <section className="code-viewer" aria-label={file.path}>
            {lines.length === 0 ? (
              <div className="panel-state mono">(empty file)</div>
            ) : (
              lines.map((line) => {
                const isHighlighted =
                  rangeStart !== null &&
                  rangeEnd !== null &&
                  line.number >= rangeStart &&
                  line.number <= rangeEnd
                const isFirstHighlighted = rangeStart !== null && line.number === rangeStart

                return (
                  <div
                    key={line.number}
                    ref={isFirstHighlighted ? firstHighlightedRef : undefined}
                    className={isHighlighted ? 'code-line code-line--highlighted' : 'code-line'}
                  >
                    <span className="code-line-num mono tabular" aria-hidden="true">
                      {line.number}
                    </span>
                    <span className="code-line-text mono">{line.text || ' '}</span>
                  </div>
                )
              })
            )}
          </section>
        )}
      </div>
    </section>
  )
}
