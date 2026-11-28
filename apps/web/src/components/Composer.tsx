import { Select } from '@base-ui/react/select'
import { Toggle } from '@base-ui/react/toggle'
import type { ProviderDto } from '@corvus/shared'
import { ArrowUp, Check, ChevronDown, Square, Zap } from 'lucide-react'
import { type FormEvent, type KeyboardEvent, useEffect, useRef, useState } from 'react'
import { Hint } from './Hint.tsx'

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
  const providerBadgeText = activeProvider
    ? formatProviderBadge(activeProvider, reportedModel)
    : undefined
  const currentModelOption =
    activeProvider?.models.find((m) => m.id === selectedModel) ??
    activeProvider?.models.find((m) => m.id === 'default')
  const unavailableDetail =
    !activeProvider && providers.length > 0
      ? providers.map((p) => `${p.label}: ${p.detail}`).join(' · ')
      : null
  const fastDisabled = streaming || Boolean(activeProvider?.fastModeUnavailable)
  const fastHint =
    activeProvider?.fastModeUnavailable ??
    'Fast mode: faster output at a higher cost (may use extra usage on subscriptions)'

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
              {activeProvider ? (
                <Hint label={providerBadgeText} side="top" align="start">
                  <span
                    className="provider-badge provider-badge--status"
                    // biome-ignore lint/a11y/noNoninteractiveTabindex: keyboard-focusable tooltip trigger when text hides on narrow screens
                    tabIndex={0}
                    role="status"
                    aria-label={providerBadgeText}
                  >
                    <span className="status-bead status-bead--success" aria-hidden="true" />
                    <span className="mono provider-badge-text">{providerBadgeText}</span>
                  </span>
                </Hint>
              ) : (
                <div className="provider-badge">
                  {statusLoaded ? (
                    <div className="provider-unavailable" role="status">
                      <span className="status-bead status-bead--danger" aria-hidden="true" />
                      <span className="provider-unavailable-title">No provider available</span>
                      {unavailableDetail && (
                        <span
                          className="provider-unavailable-detail mono"
                          title={unavailableDetail}
                        >
                          {unavailableDetail}
                        </span>
                      )}
                    </div>
                  ) : (
                    <span className="mono text-muted">Checking provider…</span>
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
