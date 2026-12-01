import { Collapsible } from '@base-ui/react/collapsible'
import type { ChatEvent } from '@corvus/shared'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { useState } from 'react'

type ToolCallsProps = {
  events: readonly ChatEvent[]
  live: boolean
}

type ToolCallItem = {
  id: string
  label: string
  isError: boolean
  completed: boolean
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
      items.push({
        id: event.id,
        label: formatToolCall(event.name, event.input),
        isError: result?.isError ?? false,
        completed: result !== undefined,
      })
    }
  }
  return items
}

export function ToolCalls({ events, live }: ToolCallsProps) {
  const [expanded, setExpanded] = useState(false)
  const calls = collectToolCalls(events)

  if (calls.length === 0) return null

  if (live) {
    return (
      <section className="tool-calls tool-calls--live" aria-label="Tool activity">
        {calls.map((call) => (
          <div
            key={call.id}
            className={call.isError ? 'tool-call-line tool-call-line--error' : 'tool-call-line'}
          >
            <span className="tool-call-arrow" aria-hidden="true">
              →
            </span>
            <span className="tool-call-text">{call.label}</span>
          </div>
        ))}
      </section>
    )
  }

  const countLabel = calls.length === 1 ? 'Used 1 tool' : `Used ${calls.length} tools`

  return (
    <Collapsible.Root className="tool-calls" open={expanded} onOpenChange={setExpanded}>
      <Collapsible.Trigger className="tool-calls-toggle">
        {expanded ? (
          <ChevronDown size={13} aria-hidden="true" />
        ) : (
          <ChevronRight size={13} aria-hidden="true" />
        )}
        <span>{countLabel}</span>
      </Collapsible.Trigger>
      <Collapsible.Panel className="tool-calls-list">
        {calls.map((call) => (
          <div
            key={call.id}
            className={call.isError ? 'tool-call-line tool-call-line--error' : 'tool-call-line'}
          >
            <span className="tool-call-arrow" aria-hidden="true">
              →
            </span>
            <span className="tool-call-text">{call.label}</span>
          </div>
        ))}
      </Collapsible.Panel>
    </Collapsible.Root>
  )
}
