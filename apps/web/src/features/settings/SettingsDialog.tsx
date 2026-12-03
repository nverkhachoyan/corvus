import './settings-dialog.css'
import type { ModelChoice } from '@corvus/shared/models'
import { X } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import {
  useProviders,
  useSetGlobalDefault,
  useSetShowThinking,
  useSettings,
} from '../../api/settings.ts'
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
 * Settings (M19): the global default model, which every device and server job follows, whether
 * answers show the model's thinking (M25, also global), and the theme, which stays per browser.
 * A bottom sheet on a phone.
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
  const setShowThinking = useSetShowThinking()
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
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
    >
      <DialogContent showCloseButton={false} sheet className="settings-dialog gap-0 p-0">
        <header className="settings-head">
          <DialogTitle className="settings-title">Settings</DialogTitle>
          <DialogClose
            render={
              <Button
                variant="ghost"
                size="icon-sm"
                className="settings-close"
                aria-label="Close"
              />
            }
          >
            <X size={16} aria-hidden="true" />
          </DialogClose>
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
          <section className="settings-group" aria-labelledby="settings-answers">
            <h2 id="settings-answers" className="settings-group-title">
              Answers
            </h2>
            <div className="settings-switch">
              <div className="settings-switch-text">
                <Label htmlFor="settings-show-thinking">Show thinking</Label>
                <span id="settings-show-thinking-note" className="settings-help">
                  The model's reasoning, in a short block you can expand. Kept either way.
                </span>
              </div>
              <Switch
                id="settings-show-thinking"
                aria-describedby="settings-show-thinking-note"
                checked={settings.data?.showThinking ?? true}
                disabled={!settings.data}
                onCheckedChange={(on) => setShowThinking.mutate(on)}
              />
            </div>
            {setShowThinking.error && <StateLine error>{setShowThinking.error.message}</StateLine>}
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
      </DialogContent>
    </Dialog>
  )
}
