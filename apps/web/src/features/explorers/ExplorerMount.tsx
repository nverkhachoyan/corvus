import './kit/explorer.css'
import { EXPLORERS, explorerParams, isExplorerName } from '@corvus/shared/explorers'
import { Component, type ReactNode, Suspense } from 'react'
import { StateLine } from '../../ui/StateLine.tsx'
import { EXPLORER_COMPONENTS } from './registry.ts'

/** Keeps a failing explorer to one line, so the rest of the section still reads. */
class ExplorerBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true }
  }

  render(): ReactNode {
    if (this.state.failed) {
      return (
        <StateLine className="explorer-state" error>
          This explorer stopped working. Reload the page to try again.
        </StateLine>
      )
    }
    return this.props.children
  }
}

/**
 * An explorer from the catalog (ADR-0012), loaded on demand, starting from `preset`: the
 * passage's values as its parameters (ADR-0013). The controls still move. An aside mounts one;
 * until guides go, a guide's `::explorer` block does too. `title` is a label above it; `line`
 * is the guide block's source line, for the Reader's scroll to cited lines.
 */
export function ExplorerMount({
  name,
  preset,
  title = null,
  line,
}: {
  name: string
  preset: Readonly<Record<string, string>>
  title?: ReactNode
  line?: number
}) {
  if (!isExplorerName(name)) {
    return (
      <StateLine className="explorer-state" error>
        Corvus doesn't have the explorer {name}.
      </StateLine>
    )
  }
  const Explorer = EXPLORER_COMPONENTS[name]
  const params = explorerParams(name, preset)
  return (
    <section className="explorer-host" aria-label={EXPLORERS[name].title} data-line={line}>
      {title && <p className="explorer-title">{title}</p>}
      <ExplorerBoundary>
        <Suspense
          fallback={<StateLine className="explorer-state">Loading the explorer…</StateLine>}
        >
          <Explorer params={params} />
        </Suspense>
      </ExplorerBoundary>
    </section>
  )
}
