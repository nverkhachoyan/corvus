import type { ChatEvent } from '@corvus/shared'
import { Layers, ListChecks } from 'lucide-react'
import { savedArtifacts } from '../../lib/artifacts.ts'
import { navigate } from '../../state/route.ts'

export function ArtifactLinks({ events }: { events: readonly ChatEvent[] }) {
  const saved = savedArtifacts(events)
  if (saved.length === 0) return null
  return (
    <div className="artifact-links">
      {saved.map((a) => {
        const Icon = a.kind === 'quiz' ? ListChecks : Layers
        return (
          <button
            key={a.id}
            type="button"
            className="artifact-link"
            data-kind={a.kind}
            onClick={() => navigate({ view: 'review', artifactId: a.id })}
          >
            <Icon size={16} aria-hidden="true" className="artifact-link-icon" />
            <span className="artifact-link-title">{a.title ?? 'Untitled'}</span>
            <span className="artifact-link-open">{a.kind === 'quiz' ? 'Take quiz' : 'Study'}</span>
          </button>
        )
      })}
    </div>
  )
}
