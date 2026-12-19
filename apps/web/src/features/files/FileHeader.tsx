import type { LineRange } from '@corvus/client/refs'
import type { ArtifactKind } from '@corvus/shared/artifacts'
import {
  BookOpen,
  Check,
  Copy,
  FileCode2,
  Layers,
  ListChecks,
  MessageSquarePlus,
  WrapText,
  X,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Hint } from '../../ui/Hint.tsx'
import { formatLineRangeLabel, lineRangeCount } from './lineSelection.logic.ts'

export type BreadcrumbItem = {
  label: string
  ref: string
  isLeaf: boolean
}

export function FileHeader({
  breadcrumbs,
  isDir,
  hasFile,
  effectiveRef,
  isMarkdown,
  showPreview,
  wrap,
  copyState,
  shownRange,
  hasSelection,
  hasCitedRange,
  onSelectRef,
  onAskRef,
  onGenerate,
  onToggleMarkdownPreview,
  onToggleWrap,
  onCopyRef,
  onBackToCited,
  onClearSelection,
}: {
  breadcrumbs: readonly BreadcrumbItem[]
  isDir: boolean
  hasFile: boolean
  effectiveRef: string
  isMarkdown: boolean
  showPreview: boolean
  wrap: boolean
  copyState: 'idle' | 'copied' | 'failed'
  shownRange: LineRange | null
  hasSelection: boolean
  hasCitedRange: boolean
  onSelectRef: (ref: string) => void
  onAskRef: (ref: string) => void
  onGenerate: (kind: ArtifactKind, ref: string) => void
  onToggleMarkdownPreview: () => void
  onToggleWrap: () => void
  onCopyRef: () => void
  onBackToCited: () => void
  onClearSelection: () => void
}) {
  const shownLineCount = shownRange ? lineRangeCount(shownRange) : 0
  const shownRangeLabel = shownRange ? formatLineRangeLabel(shownRange) : null
  const activeRange = !showPreview && shownRange !== null
  const askLabel = activeRange ? 'Ask about these lines in chat' : 'Ask about this file in chat'
  const quizLabel = activeRange ? 'Make a quiz on these lines' : 'Make a quiz on this file'
  const cardsLabel = activeRange ? 'Make flashcards on these lines' : 'Make flashcards on this file'

  return (
    <header className="file-panel-header">
      <div className="file-panel-crumb-row">
        <nav
          className="file-breadcrumb mono"
          aria-label="File path"
          title={breadcrumbs.map((b) => b.label).join(' / ')}
        >
          {breadcrumbs.map((item, idx) => (
            <span
              key={item.ref}
              className={
                item.isLeaf
                  ? 'file-breadcrumb-part file-breadcrumb-part--leaf'
                  : 'file-breadcrumb-part'
              }
            >
              {idx > 0 && (
                <span className="file-breadcrumb-sep" aria-hidden="true">
                  /
                </span>
              )}
              {item.isLeaf ? (
                <span className="file-breadcrumb-leaf">{item.label}</span>
              ) : (
                <button
                  type="button"
                  className="file-breadcrumb-btn"
                  onClick={() => onSelectRef(item.ref)}
                  title={`Browse ${item.ref}`}
                >
                  {item.label}
                </button>
              )}
            </span>
          ))}
        </nav>

        {!isDir && (
          <div className="file-panel-actions">
            <Hint label={askLabel} side="bottom">
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label={askLabel}
                onClick={() => onAskRef(effectiveRef)}
              >
                <MessageSquarePlus size={15} aria-hidden="true" />
              </Button>
            </Hint>
            <Hint label={quizLabel} side="bottom">
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label={quizLabel}
                onClick={() => onGenerate('quiz', effectiveRef)}
              >
                <ListChecks size={15} aria-hidden="true" />
              </Button>
            </Hint>
            <Hint label={cardsLabel} side="bottom">
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label={cardsLabel}
                onClick={() => onGenerate('flashcards', effectiveRef)}
              >
                <Layers size={15} aria-hidden="true" />
              </Button>
            </Hint>
            {isMarkdown && (
              <Hint label={showPreview ? 'Show Markdown source' : 'Show preview'} side="bottom">
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label={showPreview ? 'Show Markdown source' : 'Show preview'}
                  onClick={onToggleMarkdownPreview}
                >
                  {showPreview ? (
                    <FileCode2 size={15} aria-hidden="true" />
                  ) : (
                    <BookOpen size={15} aria-hidden="true" />
                  )}
                </Button>
              </Hint>
            )}
            {!showPreview && (
              <Hint label={wrap ? "Don't wrap long lines" : 'Wrap long lines'} side="bottom">
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label="Wrap long lines"
                  aria-pressed={wrap}
                  onClick={onToggleWrap}
                >
                  <WrapText size={15} aria-hidden="true" />
                </Button>
              </Hint>
            )}
            <Hint
              label={copyState === 'copied' ? 'Copied' : `Copy ${effectiveRef}`}
              side="bottom"
              align="end"
            >
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                onClick={onCopyRef}
                aria-label={
                  copyState === 'copied'
                    ? 'Ref copied'
                    : copyState === 'failed'
                      ? 'Copy failed'
                      : 'Copy ref'
                }
              >
                {copyState === 'copied' ? (
                  <Check size={15} aria-hidden="true" />
                ) : (
                  <Copy size={15} aria-hidden="true" />
                )}
              </Button>
            </Hint>
          </div>
        )}
      </div>

      {!isDir && hasFile && shownRange && !showPreview && (
        <div className="file-panel-range">
          <span className="mono tabular">{shownRangeLabel}</span>
          <span className="file-panel-range-count tabular">
            {shownLineCount} {shownLineCount === 1 ? 'line' : 'lines'}
            {hasSelection ? ' selected' : ' cited'}
          </span>
          {hasSelection && hasCitedRange && (
            <Button type="button" variant="text-link" size="inline" onClick={onBackToCited}>
              Back to cited lines
            </Button>
          )}
          {hasSelection && (
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              className="file-panel-range-clear"
              aria-label="Clear line selection"
              onClick={onClearSelection}
            >
              <X size={13} aria-hidden="true" />
            </Button>
          )}
        </div>
      )}
    </header>
  )
}
