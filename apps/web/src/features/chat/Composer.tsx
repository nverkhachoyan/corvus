import './composer.css'
import type { ProviderDto } from '@corvus/shared'
import { type ModelChoice, shortModelName } from '@corvus/shared/models'
import { ChevronDown, X, Zap } from 'lucide-react'
import { type FormEvent, useEffect, useRef, useState } from 'react'
import {
  PromptInput,
  PromptInputFooter,
  PromptInputHeader,
  PromptInputSubmit,
  PromptInputTextarea,
  PromptInputTools,
} from '@/components/ai-elements/prompt-input'
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from '@/components/ui/popover'
import { modelDisplayName, providerBrand } from '../../lib/models.ts'
import type { ChatContext } from '../../state/draft.ts'
import { BrandIcon } from '../../ui/BrandIcon.tsx'
import { Hint } from '../../ui/Hint.tsx'
import { ModelFields, ProviderMark } from './ModelFields.tsx'

type ComposerProps = {
  streaming: boolean
  /**
   * Take focus when it appears. Off beside the Reader and Review (M18), where the page's own
   * keys (a quiz's 1–6 and Enter) must keep working until you click into the chat.
   */
  focusOnMount?: boolean
  /** Short enough to sit on one line of a phone's composer. */
  placeholder?: string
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
  const brand = providerBrand(provider.id)
  const triggerLabel = `Model: ${name} (${provider.label})${showEffort ? `, ${choice.effort} effort` : ''}${showFast ? ', fast' : ''}`
  const isNotebookDefault = notebookDefault !== null && sameChoice(notebookDefault, choice)

  return (
    <Popover>
      <PopoverTrigger className="mp-trigger" disabled={disabled} aria-label={triggerLabel}>
        {brand ? (
          <BrandIcon brand={brand} size={15} />
        ) : (
          available.length > 1 && <span className="mp-trigger-provider">{provider.label}</span>
        )}
        <span className="mp-trigger-name">{name}</span>
        {showEffort && <span className="mp-trigger-effort">{choice.effort}</span>}
        {showFast && <Zap size={12} aria-hidden="true" className="mp-trigger-fast" />}
        <ChevronDown size={12} aria-hidden="true" className="mp-trigger-icon" />
      </PopoverTrigger>
      <PopoverContent side="top" align="start" sideOffset={8} className="mp-popup w-auto">
        <PopoverTitle className="sr-only">Model settings</PopoverTitle>
        <ModelFields providers={providers} value={choice} onChange={onChoose} />
        {notebookDefault && (
          <p className="mp-note">
            Notebook default: <ChoiceName choice={notebookDefault} providers={providers} />
          </p>
        )}
        <button
          type="button"
          className="mp-action"
          disabled={isNotebookDefault}
          onClick={() => onMakeNotebookDefault(choice)}
        >
          {isNotebookDefault ? 'This is the notebook default' : 'Make this the notebook default'}
        </button>
      </PopoverContent>
    </Popover>
  )
}

/** "✳ Opus 5.5": a choice's provider mark (or name) and its model's short name. */
function ChoiceName({
  choice,
  providers,
}: {
  choice: ModelChoice
  providers: readonly ProviderDto[]
}) {
  const provider = providers.find((p) => p.id === choice.provider)
  if (!provider) return <span>{choice.provider}</span>
  const option = provider.models.find((m) => m.id === choice.model)
  const model = option && option.label !== 'Default' ? shortModelName(option.label) : null
  if (providerBrand(provider.id) === null) {
    return <span>{model ? `${provider.label} · ${model}` : provider.label}</span>
  }
  return (
    <span className="mp-choice-name">
      <ProviderMark providerId={provider.id} size={13} />
      {model ? (
        <>
          <span className="sr-only">{provider.label} </span>
          {model}
        </>
      ) : (
        provider.label
      )}
    </span>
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
  placeholder = 'Ask about your notebook…',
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
        <PromptInput
          // A quiet lift rather than a coloured ring: the composer holds focus most of the time.
          className="composer-box focus-within:border-[var(--line-strong)] focus-within:shadow-[0_2px_12px_rgb(0_0_0/0.07)]"
          onSubmit={handleSubmit}
        >
          {context.length > 0 && (
            <PromptInputHeader>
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
            </PromptInputHeader>
          )}
          <label className="sr-only" htmlFor="chat-composer-input">
            Ask Corvus about your study sources
          </label>
          <PromptInputTextarea
            id="chat-composer-input"
            ref={textareaRef}
            className="composer-textarea"
            placeholder={placeholder}
            value={text}
            disabled={streaming}
            onChange={(event) => handleInputChange(event.target.value)}
            onSubmitKey={() => submitText(text)}
          />

          <PromptInputFooter className="composer-bar">
            <PromptInputTools>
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
                  {!statusLoaded
                    ? 'Checking providers…'
                    : (statusError ?? 'No agent CLI installed')}
                </span>
              )}
            </PromptInputTools>

            {streaming ? (
              <Hint label="Stop" side="top" align="end">
                <PromptInputSubmit status="streaming" onStop={onStop} className="composer-send" />
              </Hint>
            ) : (
              <Hint label="Send (Enter)" side="top" align="end">
                <PromptInputSubmit status="ready" disabled={!canSend} className="composer-send" />
              </Hint>
            )}
          </PromptInputFooter>
        </PromptInput>
      </div>
    </div>
  )
}
