import './composer.css'
import { Popover } from '@base-ui/react/popover'
import type { ProviderDto } from '@corvus/shared'
import { choiceLabel, type ModelChoice } from '@corvus/shared/models'
import { ArrowUp, ChevronDown, Square, X, Zap } from 'lucide-react'
import { type FormEvent, type KeyboardEvent, useEffect, useRef, useState } from 'react'
import { modelDisplayName } from '../../lib/models.ts'
import type { ChatContext } from '../../state/draft.ts'
import { Hint } from '../../ui/Hint.tsx'
import { ModelFields } from './ModelFields.tsx'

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
  /** What answers in this chat; null until providers load. */
  choice: ModelChoice | null
  /** Changes this chat only (M19). */
  onChoose: (next: ModelChoice) => void
  /** The notebook's own default, when it has one, for a line in the popover. */
  notebookDefault: ModelChoice | null
  onMakeNotebookDefault: (choice: ModelChoice) => void
  onSend: (text: string) => void
  onStop: () => void
  /** Text to place in the composer for editing; a new `id` replaces what is there. */
  draft?: { id: number; text: string } | null
  /** Passages that go with the next question, as chips above the text (M16). */
  context?: readonly ChatContext[]
  onRemoveContext?: (index: number) => void
}

/**
 * What will answer, as one quiet chip: provider, model, effort and fast mode
 * all live in its popover, so the composer stays one clean line on a phone.
 */
function ModelPicker({
  providers,
  choice,
  disabled,
  onChoose,
  notebookDefault,
  onMakeNotebookDefault,
}: {
  providers: readonly ProviderDto[]
  choice: ModelChoice
  disabled: boolean
  onChoose: (next: ModelChoice) => void
  notebookDefault: ModelChoice | null
  onMakeNotebookDefault: (choice: ModelChoice) => void
}) {
  const provider = providers.find((p) => p.id === choice.provider)
  if (!provider) return null
  const available = providers.filter((p) => p.available)
  const model =
    provider.models.find((m) => m.id === choice.model) ??
    provider.models.find((m) => m.id === 'default')
  const efforts = model?.efforts ?? []
  const showEffort = choice.effort !== 'default' && efforts.includes(choice.effort)
  const name = model ? modelDisplayName(model.label) : provider.label
  const showFast = choice.fastMode && Boolean(model?.fastMode)
  const triggerLabel = `Model: ${name}${showEffort ? `, ${choice.effort} effort` : ''}${showFast ? ', fast' : ''}`
  const isNotebookDefault = notebookDefault !== null && sameChoice(notebookDefault, choice)

  return (
    <Popover.Root>
      <Popover.Trigger className="mp-trigger" disabled={disabled} aria-label={triggerLabel}>
        {available.length > 1 && <span className="mp-trigger-provider">{provider.label}</span>}
        <span className="mp-trigger-name">{name}</span>
        {showEffort && <span className="mp-trigger-effort">{choice.effort}</span>}
        {showFast && <Zap size={12} aria-hidden="true" className="mp-trigger-fast" />}
        <ChevronDown size={12} aria-hidden="true" className="mp-trigger-icon" />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner side="top" align="start" sideOffset={8} className="select-positioner">
          <Popover.Popup className="mp-popup">
            <Popover.Title className="sr-only">Model settings</Popover.Title>
            <ModelFields providers={providers} value={choice} onChange={onChoose} />
            {notebookDefault && (
              <p className="mp-note">Notebook default: {choiceLabel(notebookDefault, providers)}</p>
            )}
            <button
              type="button"
              className="mp-action"
              disabled={isNotebookDefault}
              onClick={() => onMakeNotebookDefault(choice)}
            >
              {isNotebookDefault
                ? 'This is the notebook default'
                : 'Make this the notebook default'}
            </button>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  )
}

function sameChoice(a: ModelChoice, b: ModelChoice): boolean {
  return (
    a.provider === b.provider &&
    a.model === b.model &&
    a.effort === b.effort &&
    a.fastMode === b.fastMode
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
  choice,
  onChoose,
  notebookDefault,
  onMakeNotebookDefault,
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

  const activeProvider = providers.find((p) => p.id === choice?.provider && p.available) ?? null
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
            {activeProvider && choice ? (
              <ModelPicker
                providers={providers}
                choice={choice}
                disabled={streaming}
                onChoose={onChoose}
                notebookDefault={notebookDefault}
                onMakeNotebookDefault={onMakeNotebookDefault}
              />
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
