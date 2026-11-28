import type { ProviderDto } from '@corvus/shared'
import { ArrowUp, Square, Zap } from 'lucide-react'
import { type FormEvent, type KeyboardEvent, useRef, useState } from 'react'

const SUGGESTED_PROMPTS = [
  'Where am I?',
  'What did I do this week?',
  'Review my latest code',
  "Quiz me on this week's work",
] as const

type ComposerProps = {
  streaming: boolean
  showSuggestions: boolean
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
  showSuggestions,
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
}: ComposerProps) {
  const [text, setText] = useState('')
  const textareaRef = useRef<HTMLTextAreaElement>(null)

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
        {showSuggestions && (
          <fieldset className="suggested-prompts" aria-label="Suggested prompts">
            {SUGGESTED_PROMPTS.map((prompt) => (
              <button
                key={prompt}
                type="button"
                className="prompt-chip"
                disabled={streaming}
                onClick={() => submitText(prompt)}
              >
                {prompt}
              </button>
            ))}
          </fieldset>
        )}

        <form className="composer-form" onSubmit={handleSubmit}>
          <label className="sr-only" htmlFor="chat-composer-input">
            Ask Corvus about your study sources
          </label>
          <textarea
            id="chat-composer-input"
            ref={textareaRef}
            className="composer-textarea"
            rows={2}
            placeholder="Ask about your code, notes, or recent changes…"
            value={text}
            disabled={streaming}
            onChange={(event) => handleInputChange(event.target.value)}
            onKeyDown={handleKeyDown}
          />

          <div className="composer-bar">
            <div className="composer-bar-left">
              <div className="provider-badge">
                {activeProvider ? (
                  <>
                    <span className="status-bead status-bead--success" aria-hidden="true" />
                    <span className="mono">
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
              <span className="composer-hint mono" aria-hidden="true">
                Enter to send · Shift+Enter newline
              </span>
              {streaming ? (
                <button
                  type="button"
                  className="btn btn--stop"
                  onClick={onStop}
                  aria-label="Stop response"
                >
                  <Square size={13} aria-hidden="true" />
                  <span>Stop</span>
                </button>
              ) : (
                <button
                  type="submit"
                  className="btn btn--primary"
                  disabled={!canSend}
                  aria-label="Send message"
                >
                  <ArrowUp size={14} aria-hidden="true" />
                  <span>Send</span>
                </button>
              )}
            </div>
          </div>
        </form>
      </div>
    </div>
  )
}
