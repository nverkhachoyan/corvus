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
 * An explorer a guide places with `::explorer{name=…}` (ADR-0012), loaded on demand. `title`
 * is the block's label, when it has one; `line` is the block's source line, for the Reader's
 * scroll to cited lines.
 */
export function GuideExplorer({
  name,
  attributes,
  title,
  line,
}: {
  name: string
  attributes: Readonly<Record<string, string>>
  title: ReactNode
  line?: number
}) {
  if (!isExplorerName(name)) {
    return (
      <StateLine className="explorer-state" error>
        This guide places an explorer Corvus doesn't have: {name}.
      </StateLine>
    )
  }
  const Explorer = EXPLORER_COMPONENTS[name]
  const params = explorerParams(name, attributes)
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
