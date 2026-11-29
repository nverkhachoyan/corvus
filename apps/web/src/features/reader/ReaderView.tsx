import './reader.css'
import { useEffect, useState } from 'react'
import { useGuide } from '../../api/guides.ts'
import { queryErrorMessage } from '../../api/status.ts'
import type { LineSpan } from '../../state/route.ts'
import { StateLine } from '../../ui/StateLine.tsx'
import { CitationSheet } from './CitationSheet.tsx'
import { GuideContents } from './GuideContents.tsx'
import { GuideSection } from './GuideSection.tsx'

/** The Reader (ADR-0008): a guide Corvus keeps, read as a book in the main pane. */
export function ReaderView({
  guideId,
  file,
  lines,
}: {
  guideId: string
  file: string | null
  lines: LineSpan | null
}) {
  const guideQuery = useGuide(guideId)
  const [citedRef, setCitedRef] = useState<string | null>(null)

  // A cited source belongs to the page that cited it.
  // biome-ignore lint/correctness/useExhaustiveDependencies: closes the sheet when the page changes
  useEffect(() => setCitedRef(null), [guideId, file])

  const guide = guideQuery.data
  return (
    <section className="reader" aria-label={guide?.title ?? 'Guide'}>
      {!guide ? (
        <div className="reader-scroll">
          <div className="reader-layout">
            <div className="reader-page">
              {guideQuery.error ? (
                <StateLine className="reader-state" error onRetry={() => void guideQuery.refetch()}>
                  {queryErrorMessage(guideQuery.error, 'Could not open this guide')}
                </StateLine>
              ) : (
                <StateLine className="reader-state">Opening the guide…</StateLine>
              )}
            </div>
          </div>
        </div>
      ) : file === null ? (
        <GuideContents guide={guide} onOpenBook={setCitedRef} />
      ) : (
        <GuideSection guide={guide} file={file} lines={lines} onCite={setCitedRef} />
      )}
      <CitationSheet
        refString={citedRef}
        onChangeRef={setCitedRef}
        onClose={() => setCitedRef(null)}
      />
    </section>
  )
}
