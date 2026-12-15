import { Button } from '@/components/ui/button'
import './study-chrome.css'
import { pathWithFolder } from '@corvus/client/refs'
import type { ArtifactDto, ProvenanceDto } from '@corvus/shared/artifacts'
import { AlertTriangle, ArrowLeft, ChevronDown, MessagesSquare, Sparkles, X } from 'lucide-react'
import { type ReactNode, type Ref, useCallback, useEffect, useId, useRef, useState } from 'react'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { Label } from '@/components/ui/label'
import { Progress } from '@/components/ui/progress'
import { Switch } from '@/components/ui/switch'
import { useThreads } from '../../api/threads.ts'
import { formatRelativeTime } from '../../lib/time.ts'
import { useCompanionStore } from '../../state/companion.ts'
import { sendToChat } from '../../state/draft.ts'
import { useLayoutStore } from '../../state/layout.ts'
import { RefChip } from '../files/RefChip.tsx'

export type RefProps = {
  sourceIds: readonly string[]
  activeRef: string | null
  onSelectRef: (ref: string) => void
}

export function StudyScreen({
  label,
  head,
  foot,
  bodyRef,
  children,
}: {
  label: string
  head: ReactNode
  foot?: ReactNode
  bodyRef?: Ref<HTMLDivElement>
  children: ReactNode
}) {
  return (
    <section className="study" aria-label={label}>
      <div className="study-head">
        <div className="study-col study-head-row">
          {head}
          <StudyChatButton />
        </div>
      </div>
      <div className="study-body" ref={bodyRef}>
        <div className="study-col study-content">{children}</div>
      </div>
      {foot && (
        <div className="study-foot">
          <div className="study-col study-foot-row">{foot}</div>
        </div>
      )}
    </section>
  )
}

// Mobile Review hides the app top bar, so its header surfaces the companion chat button.
function StudyChatButton() {
  const running = (useThreads().data ?? []).some((t) => t.running)
  return (
    <button
      type="button"
      className="study-chat"
      aria-label={`Chat${running ? ' (a chat is answering)' : ''}`}
      onClick={() => {
        useCompanionStore.getState().setTab('chat')
        useLayoutStore.getState().showPanel(true)
      }}
    >
      <MessagesSquare size={20} aria-hidden="true" />
      {running && <span className="streaming-dot study-chat-dot" aria-hidden="true" />}
    </button>
  )
}

export function BackButton({ onBack }: { onBack: () => void }) {
  return (
    <button type="button" className="study-back" onClick={onBack}>
      <ArrowLeft size={16} aria-hidden="true" />
      <span>Back</span>
    </button>
  )
}

export function StudyProgress({
  done,
  current,
  total,
  noun,
  onClose,
}: {
  done: number
  current: number
  total: number
  noun: string
  onClose: () => void
}) {
  const pct = total === 0 ? 0 : Math.min(100, (done / total) * 100)
  return (
    <>
      <button type="button" className="study-close" aria-label="Close" onClick={onClose}>
        <X size={20} aria-hidden="true" />
      </button>
      <Progress
        className="study-progress flex-1"
        aria-label={`${noun} ${current} of ${total}`}
        value={pct}
        min={0}
        max={100}
      />
      <span className="study-count" aria-hidden="true">
        {current}/{total}
      </span>
    </>
  )
}

// Scrolls to top and focuses the new screen without stealing focus on initial mount.
export function useScreenFocus(screenKey: string) {
  const bodyRef = useRef<HTMLDivElement | null>(null)
  const targetRef = useRef<HTMLElement | null>(null)
  const lastKeyRef = useRef(screenKey)
  const setFocusTarget = useCallback((el: HTMLElement | null) => {
    targetRef.current = el
  }, [])
  useEffect(() => {
    if (lastKeyRef.current === screenKey) return
    lastKeyRef.current = screenKey
    bodyRef.current?.scrollTo({ top: 0 })
    targetRef.current?.focus({ preventScroll: true })
  }, [screenKey])
  return { bodyRef, setFocusTarget }
}

export function StudyIntro({
  kicker,
  title,
  meta,
  titleRef,
  children,
}: {
  kicker: string
  title: string
  meta?: ReactNode
  titleRef?: (el: HTMLElement | null) => void
  children?: ReactNode
}) {
  return (
    <div className="study-intro">
      <header className="study-intro-head">
        <p className="study-kicker">{kicker}</p>
        <h1 className="study-title" tabIndex={-1} ref={titleRef}>
          {title}
        </h1>
        {meta && <p className="study-meta">{meta}</p>}
      </header>
      {children}
    </div>
  )
}

export function StaleNotice({
  count,
  noun,
  onRegenerate,
}: {
  count: number
  noun: string
  onRegenerate: () => void
}) {
  return (
    <div className="study-notice" role="status">
      <AlertTriangle size={16} aria-hidden="true" className="study-notice-icon" />
      <p className="study-notice-text">
        {count === 1 ? 'A cited file has' : `${count} cited files have`} changed since this {noun}{' '}
        was made.{' '}
        <Button
          type="button"
          variant="text-link"
          size="inline"
          className="font-semibold text-[var(--warning)] underline hover:text-[var(--warning)]"
          onClick={onRegenerate}
        >
          Regenerate
        </Button>
      </p>
    </div>
  )
}

export function OptionSwitch({
  label,
  checked,
  onChange,
}: {
  label: string
  checked: boolean
  onChange: (next: boolean) => void
}) {
  const id = useId()
  return (
    <div className="study-option">
      <Label htmlFor={id} className="study-option-label">
        {label}
      </Label>
      <Switch id={id} checked={checked} onCheckedChange={(next) => onChange(next)} />
    </div>
  )
}

function shortHash(version: string): string {
  return version.replace(/^\w+:/, '').slice(0, 7)
}

function SourceChip({
  entry,
  ...refProps
}: { entry: ProvenanceDto } & Omit<RefProps, 'sourceIds'>) {
  const ref = `${entry.sourceId}:${entry.path}`
  const saved = shortHash(entry.version)
  const status = entry.missing ? 'missing' : entry.stale ? 'changed' : null
  return (
    <span className="study-source">
      <RefChip
        refString={ref}
        label={pathWithFolder(entry.path)}
        active={refProps.activeRef === ref}
        onSelect={refProps.onSelectRef}
        title={
          status
            ? `${ref}, saved at ${saved}, ${status} on disk since`
            : `${ref}, saved at ${saved}`
        }
        className={
          entry.missing ? 'ref-chip--missing' : entry.stale ? 'ref-chip--stale' : undefined
        }
      />
      <span className="study-source-version">
        {saved}
        {status && ` · ${status}`}
      </span>
    </span>
  )
}

export function ArtifactDetails({
  artifact,
  modelName,
  onOpenThread,
  onDelete,
  activeRef,
  onSelectRef,
  children,
}: {
  artifact: ArtifactDto
  modelName: string
  onOpenThread: (threadId: string) => void
  onDelete: () => void
  children?: ReactNode
} & Omit<RefProps, 'sourceIds'>) {
  const threadId = artifact.threadId
  const { query, changesSince } = artifact.scope
  const covers = [query, changesSince && `since ${changesSince}`].filter(Boolean).join(' · ')
  return (
    <Collapsible className="study-details">
      <CollapsibleTrigger className="study-details-toggle">
        <span>Details</span>
        <ChevronDown size={16} aria-hidden="true" className="study-details-chevron" />
      </CollapsibleTrigger>
      <CollapsibleContent className="study-details-panel">
        <dl className="study-facts">
          {covers && (
            <div className="study-fact">
              <dt>Covers</dt>
              <dd>{covers}</dd>
            </div>
          )}
          {artifact.provenance.length > 0 && (
            <div className="study-fact">
              <dt>Sources</dt>
              <dd className="study-fact-list">
                {artifact.provenance.map((entry) => (
                  <SourceChip
                    key={`${entry.sourceId}:${entry.path}`}
                    entry={entry}
                    activeRef={activeRef}
                    onSelectRef={onSelectRef}
                  />
                ))}
              </dd>
            </div>
          )}
          <div className="study-fact">
            <dt>Made</dt>
            <dd>
              {formatRelativeTime(artifact.createdAt)} by {modelName}
              {threadId && (
                <>
                  {' · '}
                  <Button
                    type="button"
                    variant="text-link"
                    size="inline"
                    className="text-primary"
                    onClick={() => onOpenThread(threadId)}
                  >
                    Open chat
                  </Button>
                </>
              )}
            </dd>
          </div>
          {artifact.updatedAt && (
            <div className="study-fact">
              <dt>Updated</dt>
              <dd>{formatRelativeTime(artifact.updatedAt)}</dd>
            </div>
          )}
          {children}
        </dl>
        <Button
          type="button"
          variant="text-link"
          size="inline"
          className="study-delete flex text-[var(--danger)] hover:text-[var(--danger)]"
          onClick={onDelete}
        >
          Delete {artifact.kind === 'quiz' ? 'quiz' : 'deck'}
        </Button>
      </CollapsibleContent>
    </Collapsible>
  )
}

export function ReviewRow({
  mark,
  summary,
  badge,
  children,
}: {
  mark?: ReactNode
  summary: string
  badge?: ReactNode
  children: ReactNode
}) {
  return (
    <li className={mark ? 'study-review-item' : 'study-review-item study-review-item--plain'}>
      <Collapsible>
        <CollapsibleTrigger className="study-review-head">
          {mark}
          <span className="study-review-summary">{summary}</span>
          {badge}
          <ChevronDown size={16} aria-hidden="true" className="study-review-chevron" />
        </CollapsibleTrigger>
        <CollapsibleContent className="study-review-body">{children}</CollapsibleContent>
      </Collapsible>
    </li>
  )
}

export function Citations({
  refs,
  shownIn,
  activeRef,
  onSelectRef,
}: {
  refs: readonly string[]
  shownIn?: string
} & Omit<RefProps, 'sourceIds'>) {
  const rest = shownIn ? refs.filter((ref) => !shownIn.includes(ref)) : refs
  if (rest.length === 0) return null
  return (
    <div className="study-cites">
      {rest.map((ref) => (
        <RefChip key={ref} refString={ref} active={activeRef === ref} onSelect={onSelectRef} />
      ))}
    </div>
  )
}

export function isStudyKey(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return true
  if (target === document.body || target === document.documentElement) return true
  if (
    target.closest(
      'input, textarea, select, [contenteditable], dialog, [role="dialog"], [role="alertdialog"]',
    )
  ) {
    return false
  }
  return target.closest('.study') !== null
}

// Radio inputs ignore Enter, so let study shortcuts submit them while deferring to buttons/links.
export function enterIsHandled(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  if (target.closest('[role="radio"]')) return false
  return Boolean(target.closest('button, a, [role="button"], [role="switch"], [role="tab"]'))
}

export function StudySectionHead({
  id,
  title,
  drillPrompt,
  children,
}: {
  id: string
  title: string
  drillPrompt: string | null
  children?: ReactNode
}) {
  const [asked, setAsked] = useState(false)
  return (
    <div className="study-section-head">
      <h2 id={id} className="study-section-title">
        {title}
      </h2>
      <div className="study-section-actions">
        {drillPrompt && (
          <button
            type="button"
            className="study-drill"
            disabled={asked}
            onClick={() => {
              setAsked(true)
              sendToChat(drillPrompt, { send: true })
            }}
          >
            <Sparkles size={14} aria-hidden="true" />
            {asked ? 'Asked in chat' : 'Quiz me on these'}
          </button>
        )}
        {children}
      </div>
    </div>
  )
}
