import type { ProviderDto } from '@corvus/shared'
import type { IngestAgentOptions } from '@corvus/shared/ingest'
import type { ModelChoice } from '@corvus/shared/models'
import { useId } from 'react'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'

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
  const providerItems = providers.map((p) => ({ value: p.id, label: p.label }))
  const modelItems = (provider?.models ?? []).map((m) => ({ value: m.id, label: m.label }))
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
          <div className="form-field">
            <span id={`${id}-provider-label`} className="form-label">
              Provider
            </span>
            <Select
              items={providerItems}
              value={provider.id}
              disabled={disabled}
              onValueChange={(next) => {
                if (next !== null) onChange({ ...value, provider: next, model: null })
              }}
            >
              <SelectTrigger
                id={`${id}-provider`}
                aria-labelledby={`${id}-provider-label`}
                className="w-full"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent alignItemWithTrigger={false} align="start">
                {providerItems.map((item) => (
                  <SelectItem key={item.value} value={item.value}>
                    {item.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {provider.models.length > 1 && (
            <div className="form-field">
              <span id={`${id}-model-label`} className="form-label">
                Model
              </span>
              <Select
                items={modelItems}
                value={value.model ?? 'default'}
                disabled={disabled}
                onValueChange={(next) => {
                  if (next !== null) onChange({ ...value, model: next === 'default' ? null : next })
                }}
              >
                <SelectTrigger
                  id={`${id}-model`}
                  aria-labelledby={`${id}-model-label`}
                  className="w-full"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent alignItemWithTrigger={false} align="start">
                  {modelItems.map((item) => (
                    <SelectItem key={item.value} value={item.value}>
                      {item.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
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
