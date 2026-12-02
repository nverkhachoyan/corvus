import './composer.css'
import { Popover } from '@base-ui/react/popover'
import { Radio } from '@base-ui/react/radio'
import { RadioGroup } from '@base-ui/react/radio-group'
import { Switch } from '@base-ui/react/switch'
import type { ProviderDto } from '@corvus/shared'
import { ArrowUp, ChevronDown, Square, X, Zap } from 'lucide-react'
import { type FormEvent, type KeyboardEvent, useEffect, useId, useRef, useState } from 'react'
import { modelDisplayName, resolveProvider } from '../../lib/prefs.ts'
import type { ChatContext } from '../../state/draft.ts'
import { Hint } from '../../ui/Hint.tsx'

type ComposerProps = {
  streaming: boolean
  /**
   * Take focus when it appears. Off beside the Reader and Review (M18), where the page's own
   * keys (a quiz's 1–6 and Enter) must keep working until you click into the chat.
   */
  focusOnMount?: boolean
  providers: readonly ProviderDto[]
  statusLoaded: boolean
  statusError: string | null
  selectedProviderId: string | null
  selectedModel: string
  selectedEffort: string
  fastMode: boolean
  onSelectProvider: (providerId: string) => void
  onSelectModel: (model: string) => void
  onSelectEffort: (effort: string) => void
  onToggleFastMode: () => void
  onSend: (text: string) => void
  onStop: () => void
  /** Text to place in the composer for editing; a new `id` replaces what is there. */
  draft?: { id: number; text: string } | null
  /** Passages that go with the next question, as chips above the text (M16). */
  context?: readonly ChatContext[]
  onRemoveContext?: (index: number) => void
}

type Choice = { value: string; label: string; note?: string }

/** One labelled group of choices inside the model popover. */
function ChoiceList({
  label,
  value,
  choices,
  layout,
  onChange,
}: {
  label: string
  value: string
  choices: readonly Choice[]
  layout: 'rows' | 'pills'
  onChange: (next: string) => void
}) {
  const labelId = useId()
  return (
    <div className="mp-section">
      {/* Names the group through aria-labelledby; hidden so browse mode doesn't read it twice. */}
      <span id={labelId} className="mp-label" aria-hidden="true">
        {label}
      </span>
      <RadioGroup
        className={layout === 'rows' ? 'mp-rows' : 'mp-pills'}
        aria-labelledby={labelId}
        value={value}
        onValueChange={(next) => {
          const picked = choices.find((c) => c.value === next)
          if (picked) onChange(picked.value)
        }}
      >
        {choices.map((c, i) => (
          <Radio.Root
            key={c.value}
            value={c.value}
            className={layout === 'rows' ? 'mp-row' : 'mp-pill'}
            // The note is a description, not part of the name ("Sonnet 5.5", then its note).
            aria-labelledby={`${labelId}-${i}`}
            aria-describedby={c.note ? `${labelId}-${i}-note` : undefined}
          >
            <span id={`${labelId}-${i}`} className="mp-row-label">
              {c.label}
            </span>
            {c.note && (
              <span id={`${labelId}-${i}-note`} className="mp-row-note">
                {c.note}
              </span>
            )}
          </Radio.Root>
        ))}
      </RadioGroup>
    </div>
  )
}

/**
 * What will answer, as one quiet chip: provider, model, effort and fast mode
 * all live in its popover, so the composer stays one clean line on a phone.
 */
function ModelPicker({
  providers,
  selectedProviderId,
  selectedModel,
  selectedEffort,
  fastMode,
  disabled,
  onSelectProvider,
  onSelectModel,
  onSelectEffort,
  onToggleFastMode,
}: Omit<
  ComposerProps,
  | 'streaming'
  | 'statusLoaded'
  | 'statusError'
  | 'onSend'
  | 'onStop'
  | 'draft'
  | 'context'
  | 'onRemoveContext'
> & {
  disabled: boolean
}) {
  const fastId = useId()
  const provider = resolveProvider(selectedProviderId, providers)
  if (!provider) return null
  const available = providers.filter((p) => p.available)
  const missing = providers.filter((p) => !p.available)
  const model =
    provider.models.find((m) => m.id === selectedModel) ??
    provider.models.find((m) => m.id === 'default')
  const efforts = model?.efforts ?? []
  const fastOffered = Boolean(model?.fastMode)
  const showEffort = selectedEffort !== 'default' && efforts.includes(selectedEffort)
  const name = model ? modelDisplayName(model.label) : provider.label
  const showFast = fastMode && fastOffered
  const triggerLabel = `Model: ${name}${showEffort ? `, ${selectedEffort} effort` : ''}${showFast ? ', fast' : ''}`

  return (
    <Popover.Root>
      <Popover.Trigger className="mp-trigger" disabled={disabled} aria-label={triggerLabel}>
        {available.length > 1 && <span className="mp-trigger-provider">{provider.label}</span>}
        <span className="mp-trigger-name">{name}</span>
        {showEffort && <span className="mp-trigger-effort">{selectedEffort}</span>}
        {showFast && <Zap size={12} aria-hidden="true" className="mp-trigger-fast" />}
        <ChevronDown size={12} aria-hidden="true" className="mp-trigger-icon" />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner side="top" align="start" sideOffset={8} className="select-positioner">
          <Popover.Popup className="mp-popup">
            <Popover.Title className="sr-only">Model settings</Popover.Title>
            {available.length > 1 && (
              <ChoiceList
                label="Provider"
                layout="pills"
                value={provider.id}
                choices={available.map((p) => ({ value: p.id, label: p.label }))}
                onChange={onSelectProvider}
              />
            )}
            {provider.models.length > 0 && (
              <ChoiceList
                label="Model"
                layout="rows"
                value={model?.id ?? 'default'}
                choices={provider.models.map((m) => ({
                  value: m.id,
                  label: m.id === 'default' ? 'Default' : m.label,
                  note: m.note,
                }))}
                onChange={onSelectModel}
              />
            )}
            {efforts.length > 0 && (
              <ChoiceList
                label="Effort"
                layout="pills"
                value={efforts.includes(selectedEffort) ? selectedEffort : 'default'}
                choices={[
                  { value: 'default', label: 'Auto' },
                  ...efforts.map((e) => ({ value: e, label: e })),
                ]}
                onChange={onSelectEffort}
              />
            )}
            {fastOffered && (
              <div className="mp-section mp-fast">
                <div className="mp-fast-text">
                  <label htmlFor={fastId} className="mp-row-label">
                    Fast mode
                  </label>
                  <span id={`${fastId}-note`} className="mp-row-note">
                    {provider.fastModeUnavailable ?? 'Faster output at a higher cost'}
                  </span>
                </div>
                <Switch.Root
                  id={fastId}
                  aria-describedby={`${fastId}-note`}
                  className="study-switch"
                  checked={fastMode}
                  disabled={Boolean(provider.fastModeUnavailable)}
                  onCheckedChange={onToggleFastMode}
                >
                  <Switch.Thumb className="study-switch-thumb" />
                </Switch.Root>
              </div>
            )}
            {missing.length > 0 && (
              <p className="mp-missing">Not installed: {missing.map((p) => p.label).join(', ')}</p>
            )}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  )
}

export function Composer({
  streaming,
  focusOnMount = true,
  providers,
  statusLoaded,
  statusError,
  onSend,
  onStop,
  draft,
  context = [],
  onRemoveContext,
  ...pickerProps
}: ComposerProps) {
  const [text, setText] = useState('')
  const textareaRef = useRef<HTMLTextAreaElement>(null)

  // Ready for the next question when it appears (unless told not to) and once a turn ends;
  // skipped on touch screens to keep the keyboard down.
  const wasStreamingRef = useRef(false)
  useEffect(() => {
    const turnEnded = wasStreamingRef.current && !streaming
    wasStreamingRef.current = streaming
    if (streaming || !(turnEnded || focusOnMount)) return
    if (window.matchMedia('(pointer: fine)').matches) textareaRef.current?.focus()
  }, [streaming, focusOnMount])

  useEffect(() => {
    if (!draft) return
    // A passage handed over without words keeps what was typed.
    setText((current) => draft.text || current)
    requestAnimationFrame(() => {
      const el = textareaRef.current
      if (!el) return
      el.style.height = 'auto'
      el.style.height = `${Math.min(el.scrollHeight, 200)}px`
      el.focus()
      el.setSelectionRange(el.value.length, el.value.length)
    })
  }, [draft])

  const activeProvider = resolveProvider(pickerProps.selectedProviderId, providers)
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
          {context.length > 0 && (
            <ul className="composer-context" aria-label="Passages with this question">
              {context.map((c, i) => (
                <li key={`${c.ref}|${c.quote ?? ''}`} className="composer-chip">
                  <span className="composer-chip-text">
                    <span className="composer-chip-label">{c.label}</span>
                    {c.quote && <span className="composer-chip-quote">“{c.quote}”</span>}
                  </span>
                  <button
                    type="button"
                    className="composer-chip-remove"
                    aria-label={`Remove ${c.label}`}
                    onClick={() => onRemoveContext?.(i)}
                  >
                    <X size={12} aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          )}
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
            {activeProvider ? (
              <ModelPicker providers={providers} disabled={streaming} {...pickerProps} />
            ) : (
              <span
                className={
                  statusLoaded && statusError
                    ? 'composer-status composer-status--error'
                    : 'composer-status'
                }
                role="status"
              >
                {!statusLoaded ? 'Checking providers…' : (statusError ?? 'No agent CLI installed')}
              </span>
            )}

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
        </form>
      </div>
    </div>
  )
}
