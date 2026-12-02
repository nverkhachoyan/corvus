import type { ChatEvent } from '@corvus/shared'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { useState } from 'react'
import {
  Tool,
  ToolContent,
  ToolHeader,
  ToolInput,
  type ToolState,
} from '@/components/ai-elements/tool'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'

type ToolCallsProps = {
  events: readonly ChatEvent[]
  live: boolean
}

type ToolCallItem = {
  id: string
  label: string
  input: unknown
  state: ToolState
}

const MCP_CORVUS_PREFIX = 'mcp__corvus__'

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function formatToolCall(rawName: string, input: unknown): string {
  const name = rawName.startsWith(MCP_CORVUS_PREFIX)
    ? rawName.slice(MCP_CORVUS_PREFIX.length)
    : rawName

  if (isRecord(input)) {
    if (name === 'search' && typeof input.query === 'string') {
      return `search "${input.query}"`
    }
    if ((name === 'read' || name === 'list') && typeof input.ref === 'string') {
      return `${name} ${input.ref}`
    }
    if (name === 'recent_changes') {
      return typeof input.source === 'string' ? `recent_changes ${input.source}` : 'recent_changes'
    }
    if (name === 'render_explorer' && typeof input.title === 'string') {
      return `render_explorer "${input.title}"`
    }
    if (name === 'sources' && Object.keys(input).length === 0) {
      return 'sources'
    }
    const keys = Object.keys(input)
    if (keys.length === 0) return name
    const serialized = JSON.stringify(input)
    const clipped = serialized.length > 90 ? `${serialized.slice(0, 87)}…` : serialized
    return `${name} ${clipped}`
  }

  return name
}

function collectToolCalls(events: readonly ChatEvent[]): ToolCallItem[] {
  const results = new Map<string, { isError: boolean }>()
  for (const event of events) {
    if (event.type === 'tool_result') {
      results.set(event.id, { isError: event.isError })
    }
  }

  const items: ToolCallItem[] = []
  for (const event of events) {
    if (event.type === 'tool_call') {
      const result = results.get(event.id)
      const state: ToolState =
        result === undefined ? 'running' : result.isError ? 'error' : 'completed'
      items.push({
        id: event.id,
        label: formatToolCall(event.name, event.input),
        input: event.input,
        state,
      })
    }
  }
  return items
}

function hasInspectableInput(input: unknown): boolean {
  if (input === undefined || input === null) return false
  if (isRecord(input)) return Object.keys(input).length > 0
  return true
}

function ToolCallList({ calls }: { calls: readonly ToolCallItem[] }) {
  return (
    <div className="flex flex-col gap-1.5">
      {calls.map((call) => (
        <Tool key={call.id}>
          <ToolHeader title={call.label} state={call.state} />
          {hasInspectableInput(call.input) && (
            <ToolContent>
              <ToolInput input={call.input} />
            </ToolContent>
          )}
        </Tool>
      ))}
    </div>
  )
}

export function ToolCalls({ events, live }: ToolCallsProps) {
  const [expanded, setExpanded] = useState(false)
  const calls = collectToolCalls(events)

  if (calls.length === 0) return null

  if (live) {
    return (
      <section className="tool-calls tool-calls--live" aria-label="Tool activity">
        <ToolCallList calls={calls} />
      </section>
    )
  }

  const countLabel = calls.length === 1 ? 'Used 1 tool' : `Used ${calls.length} tools`

  return (
    <Collapsible className="tool-calls" open={expanded} onOpenChange={setExpanded}>
      <CollapsibleTrigger className="tool-calls-toggle">
        {expanded ? (
          <ChevronDown size={13} aria-hidden="true" />
        ) : (
          <ChevronRight size={13} aria-hidden="true" />
        )}
        <span>{countLabel}</span>
      </CollapsibleTrigger>
      <CollapsibleContent className="tool-calls-list">
        <ToolCallList calls={calls} />
      </CollapsibleContent>
    </Collapsible>
  )
}
