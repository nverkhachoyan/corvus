import type { ProviderDto } from '@corvus/shared'
import { ArrowUp, Square, Zap } from 'lucide-react'
import { type FormEvent, type KeyboardEvent, useEffect, useRef, useState } from 'react'

type ComposerProps = {
  streaming: boolean
  providers: readonly ProviderDto[]
  statusLoaded: boolean
  selectedModel: string
  selectedEffort: string
  fastMode: boolean
  reportedModel?: string | null
  onSelectModel: (model: string) => void
  onSelectEffort: (effort: string) => void
  onToggleFastMode: () => void
  onSend: (text: string) => void
  onStop: () => void
  /** Text to place in the composer for editing; a new `id` replaces what is there. */
  draft?: { id: number; text: string } | null
}

function formatProviderLabel(provider: ProviderDto): string {
  const detail = provider.detail.trim()
  if (!detail) return provider.label

  const suffix = `(${provider.label})`
  if (detail.endsWith(suffix)) {
    const version = detail.slice(0, detail.length - suffix.length).trim()
    return version ? `${provider.label} ${version}` : provider.label
  }
  if (detail.toLowerCase().startsWith(provider.label.toLowerCase())) {
    return detail
  }
  return `${provider.label} ${detail}`
}

function formatProviderBadge(provider: ProviderDto, reportedModel?: string | null): string {
  if (reportedModel) {
    return `${provider.label} · ${reportedModel}`
  }
  return formatProviderLabel(provider)
}

export function Composer({
  streaming,
  providers,
  statusLoaded,
  selectedModel,
  selectedEffort,
  fastMode,
  reportedModel,
  onSelectModel,
  onSelectEffort,
  onToggleFastMode,
  onSend,
  onStop,
  draft,
}: ComposerProps) {
  const [text, setText] = useState('')
  const textareaRef = useRef<HTMLTextAreaElement>(null)

  // Ready for the next question once a turn ends; skipped on touch screens to keep the keyboard down.
  useEffect(() => {
    if (!streaming && window.matchMedia('(pointer: fine)').matches) {
      textareaRef.current?.focus()
    }
  }, [streaming])

  useEffect(() => {
    if (!draft) return
    setText(draft.text)
    requestAnimationFrame(() => {
      const el = textareaRef.current
      if (!el) return
      el.style.height = 'auto'
      el.style.height = `${Math.min(el.scrollHeight, 200)}px`
      el.focus()
      el.setSelectionRange(el.value.length, el.value.length)
    })
  }, [draft])

  const activeProvider = providers.find((provider) => provider.available) ?? null
  const currentModelOption =
    activeProvider?.models.find((m) => m.id === selectedModel) ??
    activeProvider?.models.find((m) => m.id === 'default')
  const unavailableDetail =
    !activeProvider && providers.length > 0
      ? providers.map((p) => `${p.label}: ${p.detail}`).join(' · ')
      : null

  const canSend = !streaming && text.trim().length > 0

  function submitText(value: string): void {
    const trimmed = value.trim()
    if (trimmed.length === 0 || streaming) return
    onSend(trimmed)
    setText('')
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto'
    }
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault()
    submitText(text)
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>): void {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault()
      submitText(text)
    }
  }

  function handleInputChange(nextValue: string): void {
    setText(nextValue)
    const el = textareaRef.current
    if (el) {
      el.style.height = 'auto'
      el.style.height = `${Math.min(el.scrollHeight, 200)}px`
    }
  }

  return (
    <div className="composer-region">
      <div className="composer-inner">
        <form className="composer-box" onSubmit={handleSubmit}>
          <label className="sr-only" htmlFor="chat-composer-input">
            Ask Corvus about your study sources
          </label>
          <textarea
            id="chat-composer-input"
            ref={textareaRef}
            className="composer-textarea"
            rows={1}
            placeholder="Ask about your code, notes, or recent changes…"
            value={text}
            disabled={streaming}
            onChange={(event) => handleInputChange(event.target.value)}
            onKeyDown={handleKeyDown}
          />

          <div className="composer-bar">
            <div className="composer-bar-left">
              <div
                className="provider-badge"
                title={
                  activeProvider ? formatProviderBadge(activeProvider, reportedModel) : undefined
                }
              >
                {activeProvider ? (
                  <>
                    <span className="status-bead status-bead--success" aria-hidden="true" />
                    <span className="mono provider-badge-text">
                      {formatProviderBadge(activeProvider, reportedModel)}
                    </span>
                  </>
                ) : statusLoaded ? (
                  <div className="provider-unavailable" role="status">
                    <span className="status-bead status-bead--danger" aria-hidden="true" />
                    <span className="provider-unavailable-title">No provider available</span>
                    {unavailableDetail && (
                      <span className="provider-unavailable-detail mono" title={unavailableDetail}>
                        {unavailableDetail}
                      </span>
                    )}
                  </div>
                ) : (
                  <span className="mono text-muted">Checking provider…</span>
                )}
              </div>

              {activeProvider?.models && activeProvider.models.length > 0 && (
                <>
                  <span className="composer-divider" aria-hidden="true" />
                  <select
                    className="model-picker mono"
                    value={selectedModel}
                    disabled={streaming}
                    onChange={(event) => onSelectModel(event.target.value)}
                    aria-label="Model"
                  >
                    {activeProvider.models.map((opt) => (
                      <option key={opt.id} value={opt.id} title={opt.note}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </>
              )}

              {currentModelOption?.efforts && currentModelOption.efforts.length > 0 && (
                <select
                  className="model-picker mono"
                  value={selectedEffort}
                  disabled={streaming}
                  onChange={(event) => onSelectEffort(event.target.value)}
                  aria-label="Effort"
                >
                  <option value="default">Default</option>
                  {currentModelOption.efforts.map((effort) => (
                    <option key={effort} value={effort}>
                      {effort}
                    </option>
                  ))}
                </select>
              )}

              {currentModelOption?.fastMode && (
                <button
                  type="button"
                  className={`btn btn--fast ${fastMode ? 'btn--fast-active' : ''}`}
                  disabled={streaming || Boolean(activeProvider?.fastModeUnavailable)}
                  aria-pressed={fastMode}
                  aria-label="Fast mode"
                  title={
                    activeProvider?.fastModeUnavailable ??
                    'Fast mode: faster output at a higher cost (may use extra usage on subscriptions)'
                  }
                  onClick={onToggleFastMode}
                >
                  <Zap size={12} aria-hidden="true" />
                  <span>Fast</span>
                </button>
              )}
            </div>

            <div className="composer-actions">
              {streaming ? (
                <button
                  type="button"
                  className="btn btn--stop composer-send"
                  onClick={onStop}
                  aria-label="Stop response"
                  title="Stop"
                >
                  <Square size={12} fill="currentColor" aria-hidden="true" />
                </button>
              ) : (
                <button
                  type="submit"
                  className="btn btn--primary composer-send"
                  disabled={!canSend}
                  aria-label="Send message"
                  title="Send (Enter)"
                >
                  <ArrowUp size={16} aria-hidden="true" />
                </button>
              )}
            </div>
          </div>
        </form>
      </div>
    </div>
  )
}
