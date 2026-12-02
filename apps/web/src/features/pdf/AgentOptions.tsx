import type { ProviderDto } from '@corvus/shared'
import type { IngestAgentOptions } from '@corvus/shared/ingest'
import type { ModelChoice } from '@corvus/shared/models'
import { useId } from 'react'

type AgentOptionsProps = {
  /** Providers that take page images. */
  providers: ProviderDto[]
  /** The notebook's default model; the pass starts on it when it takes images (M19). */
  preferred: ModelChoice | null
  value: IngestAgentOptions | null
  onChange: (next: IngestAgentOptions | null) => void
  disabled: boolean
}

/**
 * The optional agent pass (ADR-0016): off unless asked for. An agent fixes the layout of hard
 * pages from their images; a wording check refuses any change to the words.
 */
export function AgentOptions({
  providers,
  preferred,
  value,
  onChange,
  disabled,
}: AgentOptionsProps) {
  const id = useId()
  const first = providers[0]
  const start: IngestAgentOptions | null = first
    ? providers.some((p) => p.id === preferred?.provider) && preferred
      ? {
          provider: preferred.provider,
          model: preferred.model === 'default' ? null : preferred.model,
          pages: 'flagged',
        }
      : { provider: first.id, model: null, pages: 'flagged' }
    : null
  const provider = providers.find((p) => p.id === value?.provider) ?? first
  if (!first) {
    return (
      <p className="pdf-help">
        An agent can fix hard pages from their images, but no provider here takes images.
      </p>
    )
  }
  return (
    <div className="pdf-agent">
      <label className="pdf-check">
        <input
          type="checkbox"
          checked={value !== null}
          disabled={disabled}
          onChange={(e) => onChange(e.target.checked ? start : null)}
        />
        <span>Let an agent fix the layout of hard pages</span>
      </label>
      <p className="pdf-help">
        It sees each page’s image and may change headings, lists, tables and code, never the words:
        a check against the PDF refuses any edit that does.
      </p>
      {value && provider && (
        <div className="pdf-agent-fields">
          <label className="form-field" htmlFor={`${id}-provider`}>
            <span className="form-label">Provider</span>
            <select
              id={`${id}-provider`}
              className="input"
              value={provider.id}
              disabled={disabled}
              onChange={(e) => onChange({ ...value, provider: e.target.value, model: null })}
            >
              {providers.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
          </label>
          {provider.models.length > 1 && (
            <label className="form-field" htmlFor={`${id}-model`}>
              <span className="form-label">Model</span>
              <select
                id={`${id}-model`}
                className="input"
                value={value.model ?? 'default'}
                disabled={disabled}
                onChange={(e) =>
                  onChange({
                    ...value,
                    model: e.target.value === 'default' ? null : e.target.value,
                  })
                }
              >
                {provider.models.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
              </select>
            </label>
          )}
          <fieldset className="pdf-radios" disabled={disabled}>
            <legend className="form-label">Pages</legend>
            <label className="pdf-check">
              <input
                type="radio"
                name={`${id}-pages`}
                checked={value.pages === 'flagged'}
                onChange={() => onChange({ ...value, pages: 'flagged' })}
              />
              <span>Only pages the checks flag</span>
            </label>
            <label className="pdf-check">
              <input
                type="radio"
                name={`${id}-pages`}
                checked={value.pages === 'all'}
                onChange={() => onChange({ ...value, pages: 'all' })}
              />
              <span>Every page (slower, costs more)</span>
            </label>
          </fieldset>
        </div>
      )}
    </div>
  )
}
