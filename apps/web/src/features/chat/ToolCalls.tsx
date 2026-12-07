import { isParsedRef, splitRefs } from '@corvus/client/refs'
import { toolDurationLabel, turnDurationLabel } from '@corvus/client/thinking'
import type { TerminalStatus } from '@corvus/client/turn'
import type { ChatEvent } from '@corvus/shared/chat'
import {
  BookmarkCheck,
  ChevronDown,
  ChevronRight,
  Database,
  FilePen,
  FileText,
  FolderOpen,
  GitBranch,
  GitCommitHorizontal,
  Layers,
  ListChecks,
  ListTree,
  type LucideIcon,
  Pin,
  Search,
  Sparkles,
  Wrench,
} from 'lucide-react'
import { Fragment, type ReactNode, useState } from 'react'
import {
  Tool,
  ToolContent,
  ToolHeader,
  ToolInput,
  type ToolState,
} from '@/components/ai-elements/tool'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { RefChip, useRefLabel } from '../files/RefChip.tsx'
import { bookRef } from '../files/refChip.logic.ts'
import {
  describeToolCall,
  type ToolDescription,
  type ToolKind,
  toolCallsSummary,
} from './toolCalls.logic.ts'

type ToolCallsProps = {
  events: readonly ChatEvent[]
  live: boolean
  /** How the turn ended, when it failed or was stopped: a call still running ended with it. */
  terminal: TerminalStatus | null
  sourceIds: readonly string[]
  onSelectRef: (ref: string) => void
}

type ToolCallItem = {
  id: string
  input: unknown
  output: string | null
  state: ToolState
  /** Set when the turn failed or stopped while this call ran. */
  ended: TerminalStatus | null
  durationMs: number | undefined
  description: ToolDescription
}

const ICONS: Record<ToolKind, LucideIcon> = {
  read: FileText,
  search: Search,
  list: FolderOpen,
  sources: Database,
  changes: GitCommitHorizontal,
  git: GitBranch,
  contents: ListTree,
  marks: BookmarkCheck,
  explorer: Sparkles,
  quiz: ListChecks,
  cards: Layers,
  aside: Pin,
  edit: FilePen,
  other: Wrench,
}

/** How much of a tool result is shown; the rest is cut. */
const MAX_OUTPUT_CHARS = 6000

function collectToolCalls(
  events: readonly ChatEvent[],
  terminal: TerminalStatus | null,
): ToolCallItem[] {
  const results = new Map<string, { output: string; isError: boolean; durationMs?: number }>()
  for (const event of events) {
    if (event.type === 'tool_result') {
      results.set(event.id, {
        output: event.output,
        isError: event.isError,
        durationMs: event.durationMs,
      })
    }
  }

  const items: ToolCallItem[] = []
  for (const event of events) {
    if (event.type !== 'tool_call') continue
    const result = results.get(event.id)
    const ended = result === undefined ? terminal : null
    const state: ToolState =
      result === undefined
        ? ended === 'failed'
          ? 'error'
          : ended === 'interrupted'
            ? 'stopped'
            : 'running'
        : result.isError
          ? 'error'
          : 'completed'
    items.push({
      id: event.id,
      input: event.input,
      output: result?.output ?? null,
      state,
      ended,
      durationMs: result?.durationMs,
      description: describeToolCall(
        event.name,
        event.input,
        result?.output ?? null,
        result?.isError ?? false,
      ),
    })
  }
  return items
}

/** A ref named in a tool row's title, as its readable label (no chip inside a button). */
function RefTitle({ refString }: { refString: string }) {
  const label = useRefLabel(refString)
  const book = bookRef(refString)
  return <span className={book ? undefined : 'font-mono'}>{label}</span>
}

/** What a step did, in words (`Read The statx() System Call`), for the failed turn's line. */
export function ToolStepName({ events, id }: { events: readonly ChatEvent[]; id: string }) {
  const call = events.find(
    (e): e is Extract<ChatEvent, { type: 'tool_call' }> => e.type === 'tool_call' && e.id === id,
  )
  if (!call) return null
  const description = describeToolCall(call.name, call.input, null, false)
  return <ToolTitle description={{ ...description, detail: null }} plain />
}

function ToolTitle({
  description,
  plain = false,
}: {
  description: ToolDescription
  plain?: boolean
}) {
  const { verb, target, detail } = description
  let shown: ReactNode = null
  if (target?.kind === 'ref') shown = <RefTitle refString={target.ref} />
  else if (target?.kind === 'text') shown = target.text
  return (
    <>
      <span className={plain ? undefined : 'text-muted-foreground'}>{verb}</span>
      {shown !== null && <> {shown}</>}
      {detail && <span className="text-muted-foreground"> · {detail}</span>}
    </>
  )
}

/** One line of a result: refs become chips, search's «matches» are marked. */
function OutputLine({
  line,
  sourceIds,
  onSelectRef,
}: {
  line: string
  sourceIds: readonly string[]
  onSelectRef: (ref: string) => void
}) {
  let offset = 0
  return (
    <>
      {splitRefs(line, sourceIds).map((segment) => {
        const at = offset
        if (isParsedRef(segment)) {
          offset += segment.ref.length
          return (
            <RefChip key={`r${at}`} refString={segment.ref} active={false} onSelect={onSelectRef} />
          )
        }
        offset += segment.length
        return <Fragment key={`t${at}`}>{markMatches(segment)}</Fragment>
      })}
    </>
  )
}

function markMatches(text: string): ReactNode {
  if (!text.includes('«')) return text
  return text.split(/(«[^»]*»)/).map((part, i) =>
    part.startsWith('«') && part.endsWith('»') ? (
      // biome-ignore lint/suspicious/noArrayIndexKey: the parts of one fixed string
      <mark key={i} className="tool-output-match">
        {part.slice(1, -1)}
      </mark>
    ) : (
      part
    ),
  )
}

function ToolOutput({
  output,
  error,
  sourceIds,
  onSelectRef,
}: {
  output: string
  error: boolean
  sourceIds: readonly string[]
  onSelectRef: (ref: string) => void
}) {
  const clipped = output.length > MAX_OUTPUT_CHARS
  const text = clipped ? output.slice(0, MAX_OUTPUT_CHARS) : output
  return (
    <div className={error ? 'tool-output tool-output--error' : 'tool-output'}>
      {text.split('\n').map((line, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: lines of one fixed result
        <div key={i} className="tool-output-line">
          <OutputLine line={line} sourceIds={sourceIds} onSelectRef={onSelectRef} />
        </div>
      ))}
      {clipped && <div className="tool-output-more">Result shortened.</div>}
    </div>
  )
}

function ToolCallRow({
  call,
  sourceIds,
  onSelectRef,
}: {
  call: ToolCallItem
  sourceIds: readonly string[]
  onSelectRef: (ref: string) => void
}) {
  const { description } = call
  const Icon = ICONS[description.kind]
  const showOutput = description.showOutput && call.output !== null && call.output.trim() !== ''
  const showInput = description.showInput
  const expandable = showOutput || showInput
  return (
    <Tool disabled={!expandable}>
      <ToolHeader
        title={<ToolTitle description={description} />}
        icon={<Icon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />}
        mono={description.kind === 'other'}
        expandable={expandable}
        state={call.state}
        stateLabel={call.ended === 'failed' ? 'Failed' : undefined}
        duration={toolDurationLabel(call.durationMs)}
      />
      {expandable && (
        <ToolContent className="space-y-2">
          {showOutput && call.output !== null && (
            <ToolOutput
              output={call.output}
              error={call.state === 'error'}
              sourceIds={sourceIds}
              onSelectRef={onSelectRef}
            />
          )}
          {showInput && <ToolInput input={call.input} />}
        </ToolContent>
      )}
    </Tool>
  )
}

function ToolCallList({
  calls,
  sourceIds,
  onSelectRef,
}: {
  calls: readonly ToolCallItem[]
  sourceIds: readonly string[]
  onSelectRef: (ref: string) => void
}) {
  return (
    <div className="flex flex-col gap-1.5">
      {calls.map((call) => (
        <ToolCallRow key={call.id} call={call} sourceIds={sourceIds} onSelectRef={onSelectRef} />
      ))}
    </div>
  )
}

export function ToolCalls({ events, live, terminal, sourceIds, onSelectRef }: ToolCallsProps) {
  const [expanded, setExpanded] = useState(false)
  const calls = collectToolCalls(events, terminal)

  if (calls.length === 0) return null

  if (live) {
    return (
      <section className="tool-calls tool-calls--live" aria-label="Tool activity">
        <ToolCallList calls={calls} sourceIds={sourceIds} onSelectRef={onSelectRef} />
      </section>
    )
  }

  const failed = calls.filter((c) => c.state === 'error').length
  const total = turnDurationLabel(events)
  const kinds = toolCallsSummary(calls.map((c) => c.description.kind))
  const summary = total ? `${kinds} · ${total}` : kinds

  return (
    <Collapsible className="tool-calls" open={expanded} onOpenChange={setExpanded}>
      <CollapsibleTrigger className="tool-calls-toggle">
        {expanded ? (
          <ChevronDown size={13} aria-hidden="true" />
        ) : (
          <ChevronRight size={13} aria-hidden="true" />
        )}
        <span>{summary}</span>
        {failed > 0 && <span className="tool-calls-failed">· {failed} failed</span>}
      </CollapsibleTrigger>
      <CollapsibleContent className="tool-calls-list">
        <ToolCallList calls={calls} sourceIds={sourceIds} onSelectRef={onSelectRef} />
      </CollapsibleContent>
    </Collapsible>
  )
}
