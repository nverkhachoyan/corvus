import './settings-dialog.css'
import { Dialog } from '@base-ui/react/dialog'
import type { ModelChoice } from '@corvus/shared/models'
import { X } from 'lucide-react'
import { useState } from 'react'
import { useProviders, useSetGlobalDefault, useSettings } from '../../api/settings.ts'
import type { ThemePreference } from '../../lib/theme.ts'
import { StateLine } from '../../ui/StateLine.tsx'
import { ChoiceList, ModelFields } from '../chat/ModelFields.tsx'
import { fallbackNote, shownChoice } from './settings.logic.ts'

const THEMES: { value: ThemePreference; label: string }[] = [
  { value: 'system', label: 'System' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
]

/**
 * Settings (M19): the global default model, which every device and server job follows, and the
 * theme, which stays per browser. A bottom sheet on a phone.
 */
export function SettingsDialog({
  theme,
  onSetTheme,
  onClose,
}: {
  theme: ThemePreference
  onSetTheme: (theme: ThemePreference) => void
  onClose: () => void
}) {
  const settings = useSettings()
  const providers = useProviders().data ?? []
  const setGlobal = useSetGlobalDefault()
  // What was just picked, until the server answers.
  const [picked, setPicked] = useState<ModelChoice | null>(null)
  const shown =
    picked ??
    shownChoice(
      settings.data?.defaultModel ?? null,
      settings.data?.resolved?.choice ?? null,
      providers,
    )
  const note = picked ? null : fallbackNote(settings.data?.resolved, providers)

  function choose(next: ModelChoice): void {
    setPicked(next)
    setGlobal.mutate(next, { onSettled: () => setPicked(null) })
  }

  return (
    <Dialog.Root
      open
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop className="dialog-backdrop" />
        <Dialog.Popup className="settings-dialog">
          <header className="settings-head">
            <Dialog.Title className="settings-title">Settings</Dialog.Title>
            <Dialog.Close
              type="button"
              className="btn btn--ghost btn--icon settings-close"
              aria-label="Close"
            >
              <X size={16} aria-hidden="true" />
            </Dialog.Close>
          </header>
          <div className="settings-body">
            <section className="settings-group" aria-labelledby="settings-model">
              <h2 id="settings-model" className="settings-group-title">
                Default model
              </h2>
              <p className="settings-help">
                New chats start on this, unless their notebook has its own.
              </p>
              {shown ? (
                <div className="settings-fields">
                  <ModelFields providers={providers} value={shown} onChange={choose} />
                </div>
              ) : settings.isPending || providers.length === 0 ? (
                <StateLine>Checking providers…</StateLine>
              ) : (
                <StateLine>No agent CLI installed.</StateLine>
              )}
              {note && <p className="settings-help">{note}</p>}
              {setGlobal.error && <StateLine error>{setGlobal.error.message}</StateLine>}
            </section>
            <section className="settings-group" aria-labelledby="settings-theme">
              <h2 id="settings-theme" className="settings-group-title">
                Theme
              </h2>
              <div className="settings-fields">
                <ChoiceList
                  label="Theme"
                  labelHidden
                  layout="pills"
                  value={theme}
                  choices={THEMES}
                  onChange={(next) => {
                    const match = THEMES.find((t) => t.value === next)
                    if (match) onSetTheme(match.value)
                  }}
                />
              </div>
              <p className="settings-help">Just for this browser.</p>
            </section>
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
