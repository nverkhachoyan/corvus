import './chapter-rows.css'
import { Plus, X } from 'lucide-react'
import { useEffect, useId, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { ingestPageUrl } from '../../api/client.ts'
import { addRow, type ChapterRow, pageOf, removeRow, updateRow } from './pdfJob.logic.ts'

type ChapterRowsProps = {
  jobId: string
  pageCount: number
  rows: ChapterRow[]
  onChange: (rows: ChapterRow[]) => void
  disabled: boolean
  /** A re-extract keeps its one chapter's number and can't add or remove chapters. */
  fixed: boolean
}

/**
 * The chapters to extract (ADR-0018): each with a number, a title and its first and last PDF
 * page, with a small image of both pages so a wrong range shows at a glance.
 */
export function ChapterRows({
  jobId,
  pageCount,
  rows,
  onChange,
  disabled,
  fixed,
}: ChapterRowsProps) {
  return (
    <div className="chapter-rows">
      <ol className="chapter-list">
        {rows.map((row, i) => (
          <li key={row.key} className="chapter-row">
            <div className="chapter-row-head">
              <Input
                className="chapter-number tabular"
                inputMode="numeric"
                maxLength={2}
                aria-label={`Chapter ${i + 1} number`}
                value={row.number}
                disabled={disabled || fixed}
                onChange={(e) => onChange(updateRow(rows, row.key, { number: e.target.value }))}
              />
              <Input
                className="chapter-title"
                placeholder="Title"
                aria-label={`Chapter ${i + 1} title`}
                value={row.title}
                maxLength={200}
                disabled={disabled}
                onChange={(e) => onChange(updateRow(rows, row.key, { title: e.target.value }))}
              />
              {!fixed && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  className="chapter-remove"
                  aria-label={`Remove chapter ${i + 1}`}
                  disabled={disabled || rows.length === 1}
                  onClick={() => onChange(removeRow(rows, row.key))}
                >
                  <X size={15} aria-hidden="true" />
                </Button>
              )}
            </div>
            <div className="chapter-pages">
              <PageField
                jobId={jobId}
                pageCount={pageCount}
                label={`Chapter ${i + 1} first page`}
                caption="From"
                value={row.first}
                disabled={disabled}
                onChange={(first) => onChange(updateRow(rows, row.key, { first }))}
              />
              <PageField
                jobId={jobId}
                pageCount={pageCount}
                label={`Chapter ${i + 1} last page`}
                caption="To"
                value={row.last}
                disabled={disabled}
                onChange={(last) => onChange(updateRow(rows, row.key, { last }))}
              />
            </div>
          </li>
        ))}
      </ol>
      {!fixed && (
        <Button
          type="button"
          variant="ghost"
          className="chapter-add"
          disabled={disabled}
          onClick={() => onChange(addRow(rows, pageCount))}
        >
          <Plus size={14} aria-hidden="true" />
          <span>Add a chapter</span>
        </Button>
      )}
    </div>
  )
}

function PageField({
  jobId,
  pageCount,
  label,
  caption,
  value,
  disabled,
  onChange,
}: {
  jobId: string
  pageCount: number
  label: string
  caption: string
  value: string
  disabled: boolean
  onChange: (value: string) => void
}) {
  // Wait for the typing to stop before asking the server to render a page.
  const page = useSettled(pageOf(value, pageCount), 400)
  const inputId = useId()
  return (
    <label className="chapter-page" htmlFor={inputId}>
      <span className="chapter-page-line">
        <span className="chapter-page-caption">{caption}</span>
        <Input
          id={inputId}
          className="chapter-page-input tabular"
          inputMode="numeric"
          aria-label={label}
          value={value}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value)}
        />
      </span>
      <span className="chapter-thumb" data-empty={page === null ? 'true' : undefined}>
        {page !== null && (
          <img src={ingestPageUrl(jobId, page)} alt={`Page ${page}`} loading="lazy" />
        )}
      </span>
    </label>
  )
}

/** `value`, once it has stayed the same for `ms`. */
function useSettled<T>(value: T, ms: number): T {
  const [settled, setSettled] = useState(value)
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), ms)
    return () => clearTimeout(timer)
  }, [value, ms])
  return settled
}
