import { Select } from '@base-ui/react/select'
import { Toggle } from '@base-ui/react/toggle'
import type { ProviderDto } from '@corvus/shared'
import { ArrowUp, Check, ChevronDown, Square, Zap } from 'lucide-react'
import { type FormEvent, type KeyboardEvent, useEffect, useRef, useState } from 'react'
import { resolveProvider } from '../lib/prefs.ts'
import { Hint } from './Hint.tsx'

type ComposerProps = {
  streaming: boolean
  providers: readonly ProviderDto[]
  statusLoaded: boolean
  selectedProviderId: string | null
  selectedModel: string
  selectedEffort: string
  fastMode: boolean
  reportedModel?: string | null
  onSelectProvider: (providerId: string) => void
  onSelectModel: (model: string) => void
  onSelectEffort: (effort: string) => void
  onToggleFastMode: () => void
  onSend: (text: string) => void
  onStop: () => void
  /** Text to place in the composer for editing; a new `id` replaces what is there. */
  draft?: { id: number; text: string } | null
}

function formatProviderDetail(provider: ProviderDto): string {
  const detail = provider.detail.trim()
  if (!detail) return provider.available ? 'Available' : 'Unavailable'
  const suffix = `(${provider.label})`
  if (detail.endsWith(suffix)) {
    const version = detail.slice(0, detail.length - suffix.length).trim()
    return version || detail
  }
  return detail
}

function formatProviderTooltip(provider: ProviderDto, reportedModel?: string | null): string {
  const detail = formatProviderDetail(provider)
  const base =
    detail.toLowerCase().startsWith(provider.label.toLowerCase()) || detail === 'Available'
      ? provider.label === detail
        ? provider.label
        : detail === 'Available'
          ? provider.label
          : detail
      : `${provider.label} ${detail}`
  return reportedModel ? `${base} · ${reportedModel}` : base
}

type PickerOption = { value: string; label: string; note?: string }

function ComposerSelect({
  value,
  options,
  disabled,
  ariaLabel,
  onChange,
}: {
  value: string
  options: readonly PickerOption[]
  disabled: boolean
  ariaLabel: string
  onChange: (next: string) => void
}) {
  const items = options.map((o) => ({ value: o.value, label: o.label }))
  return (
    <Select.Root
      value={value}
      items={items}
      disabled={disabled}
      onValueChange={(next) => {
        if (next !== null) onChange(next)
      }}
    >
      <Select.Trigger className="model-picker mono" aria-label={ariaLabel}>
        <Select.Value className="model-picker-value" />
        <Select.Icon className="model-picker-icon">
          <ChevronDown size={11} aria-hidden="true" />
        </Select.Icon>
      </Select.Trigger>
      <Select.Portal>
        <Select.Positioner side="top" align="start" sideOffset={6} className="select-positioner">
          <Select.Popup className="select-popup">
            <Select.List className="select-list">
              {options.map((opt) => (
                <Select.Item
                  key={opt.value}
                  value={opt.value}
                  className="select-item"
                  title={opt.note}
                >
                  <Select.ItemIndicator className="select-item-indicator">
                    <Check size={12} aria-hidden="true" />
                  </Select.ItemIndicator>
                  <span className="select-item-content">
                    <Select.ItemText className="mono">{opt.label}</Select.ItemText>
                    {opt.note && <span className="select-item-note">{opt.note}</span>}
                  </span>
                </Select.Item>
              ))}
            </Select.List>
          </Select.Popup>
        </Select.Positioner>
      </Select.Portal>
    </Select.Root>
  )
}

function ProviderSelect({
  providers,
  activeProvider,
  reportedModel,
  disabled,
  onChange,
}: {
  providers: readonly ProviderDto[]
  activeProvider: ProviderDto | null
  reportedModel?: string | null
  disabled: boolean
  onChange: (providerId: string) => void
}) {
  const items = providers.map((p) => ({ value: p.id, label: p.label }))
  const triggerTooltip = activeProvider
    ? formatProviderTooltip(activeProvider, reportedModel)
    : 'No available provider detected — click to inspect'

  return (
    <Select.Root
      value={activeProvider?.id ?? null}
      items={items}
      disabled={disabled}
      onValueChange={(next) => {
        if (next !== null) onChange(next)
      }}
    >
      <Hint label={triggerTooltip} side="top" align="start">
        <Select.Trigger
          className={`model-picker provider-picker mono ${activeProvider ? '' : 'provider-picker--none'}`}
          aria-label="Provider"
        >
          <span
            className={`status-bead ${activeProvider ? 'status-bead--success' : 'status-bead--danger'}`}
            aria-hidden="true"
          />
          <span className="model-picker-value provider-picker-label">
            {activeProvider ? activeProvider.label : 'No provider'}
          </span>
          <Select.Icon className="model-picker-icon">
            <ChevronDown size={11} aria-hidden="true" />
          </Select.Icon>
        </Select.Trigger>
      </Hint>
      <Select.Portal>
        <Select.Positioner side="top" align="start" sideOffset={6} className="select-positioner">
          <Select.Popup className="select-popup provider-select-popup">
            <Select.List className="select-list">
              {providers.map((provider) => {
                const detail = formatProviderDetail(provider)
                return (
                  <Select.Item
                    key={provider.id}
                    value={provider.id}
                    disabled={!provider.available}
                    className={`select-item provider-select-item ${provider.available ? '' : 'select-item--disabled'}`}
                    title={detail}
                  >
                    <span className="select-item-indicator">
                      {provider.available ? (
                        <Select.ItemIndicator>
                          <Check size={12} aria-hidden="true" />
                        </Select.ItemIndicator>
                      ) : null}
                    </span>
                    <span className="select-item-content">
                      <span className="provider-select-head">
                        <span
                          className={`status-bead ${provider.available ? 'status-bead--success' : 'status-bead--muted'}`}
                          aria-hidden="true"
                        />
                        <Select.ItemText className="mono">{provider.label}</Select.ItemText>
                        {!provider.available && (
                          <span className="provider-select-badge mono">Unavailable</span>
                        )}
                      </span>
                      <span className="select-item-note">{detail}</span>
                    </span>
                  </Select.Item>
                )
              })}
            </Select.List>
          </Select.Popup>
        </Select.Positioner>
      </Select.Portal>
    </Select.Root>
  )
}

export function Composer({
  streaming,
  providers,
  statusLoaded,
  selectedProviderId,
  selectedModel,
  selectedEffort,
  fastMode,
  reportedModel,
  onSelectProvider,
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

  const activeProvider = resolveProvider(selectedProviderId, providers)
  const currentModelOption =
    activeProvider?.models.find((m) => m.id === selectedModel) ??
    activeProvider?.models.find((m) => m.id === 'default')
  const fastDisabled = streaming || Boolean(activeProvider?.fastModeUnavailable)
  const fastHint =
    activeProvider?.fastModeUnavailable ??
    'Fast mode: faster output at a higher cost (may use extra usage on subscriptions)'

  const canSend = !streaming && activeProvider !== null && text.trim().length > 0

  function submitText(value: string): void {
    const trimmed = value.trim()
    if (trimmed.length === 0 || streaming || activeProvider === null) return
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
              {providers.length > 0 ? (
                <ProviderSelect
                  providers={providers}
                  activeProvider={activeProvider}
                  reportedModel={reportedModel}
                  disabled={streaming}
                  onChange={onSelectProvider}
                />
              ) : (
                <div className="provider-badge">
                  {statusLoaded ? (
                    <div className="provider-unavailable" role="status">
                      <span className="status-bead status-bead--danger" aria-hidden="true" />
                      <span className="provider-unavailable-title">No provider available</span>
                    </div>
                  ) : (
                    <span className="mono text-muted">Checking providers…</span>
                  )}
                </div>
              )}

              {activeProvider?.models && activeProvider.models.length > 0 && (
                <>
                  <span className="composer-divider" aria-hidden="true" />
                  <ComposerSelect
                    value={selectedModel}
                    options={activeProvider.models.map((opt) => ({
                      value: opt.id,
                      label: opt.label,
                      note: opt.note,
                    }))}
                    disabled={streaming}
                    ariaLabel="Model"
                    onChange={onSelectModel}
                  />
                </>
              )}

              {currentModelOption?.efforts && currentModelOption.efforts.length > 0 && (
                <ComposerSelect
                  value={selectedEffort}
                  options={[
                    { value: 'default', label: 'Default' },
                    ...currentModelOption.efforts.map((effort) => ({
                      value: effort,
                      label: effort,
                    })),
                  ]}
                  disabled={streaming}
                  ariaLabel="Effort"
                  onChange={onSelectEffort}
                />
              )}

              {currentModelOption?.fastMode &&
                (fastDisabled ? (
                  <Hint label={fastHint} side="top">
                    <span className="hint-anchor">
                      <Toggle
                        className={`btn btn--fast ${fastMode ? 'btn--fast-active' : ''}`}
                        disabled
                        pressed={fastMode}
                        onPressedChange={onToggleFastMode}
                        aria-label="Fast mode"
                      >
                        <Zap size={12} aria-hidden="true" />
                        <span>Fast</span>
                      </Toggle>
                    </span>
                  </Hint>
                ) : (
                  <Hint label={fastHint} side="top">
                    <Toggle
                      className={`btn btn--fast ${fastMode ? 'btn--fast-active' : ''}`}
                      pressed={fastMode}
                      onPressedChange={onToggleFastMode}
                      aria-label="Fast mode"
                    >
                      <Zap size={12} aria-hidden="true" />
                      <span>Fast</span>
                    </Toggle>
                  </Hint>
                ))}
            </div>

            <div className="composer-actions">
              {streaming ? (
                <Hint label="Stop" side="top" align="end">
                  <button
                    type="button"
                    className="btn btn--stop composer-send"
                    onClick={onStop}
                    aria-label="Stop response"
                  >
                    <Square size={12} fill="currentColor" aria-hidden="true" />
                  </button>
                </Hint>
              ) : (
                <Hint label="Send (Enter)" side="top" align="end">
                  <button
                    type="submit"
                    className="btn btn--primary composer-send"
                    disabled={!canSend}
                    aria-label="Send message"
                  >
                    <ArrowUp size={16} aria-hidden="true" />
                  </button>
                </Hint>
              )}
            </div>
          </div>
        </form>
      </div>
    </div>
  )
}
