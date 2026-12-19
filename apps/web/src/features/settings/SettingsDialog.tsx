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
import { queryErrorMessage } from '../../api/status.ts'
import type { ThemePreference } from '../../lib/theme.ts'
import { StateLine } from '../../ui/StateLine.tsx'
import { ChoiceList, ModelFields } from '../chat/ModelFields.tsx'
import { AboutSection } from './AboutSection.tsx'
import { BackgroundModelSection } from './BackgroundModelSection.tsx'
import { SettingsRow, SettingsSection } from './SettingsSection.tsx'
import { fallbackNote, shownChoice } from './settings.logic.ts'

const THEMES: { value: ThemePreference; label: string }[] = [
  { value: 'system', label: 'System' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
]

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
  const providersQuery = useProviders()
  const providers = providersQuery.data ?? []
  const setGlobal = useSetGlobalDefault()
  const setShowThinking = useSetShowThinking()
  const [picked, setPicked] = useState<ModelChoice | null>(null)
  const loadError = settings.error ?? providersQuery.error
  const loadingModels = settings.isPending || providersQuery.isPending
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
          <SettingsSection id="settings-appearance" title="Appearance">
            <SettingsRow
              label={<span className="settings-row-label">Theme</span>}
              note="Saved in this browser only."
              noteId="settings-theme-note"
            >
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
            </SettingsRow>
          </SettingsSection>
          <SettingsSection
            id="settings-chat"
            title="Chat"
            after={
              <>
                {settings.error && (
                  <StateLine error onRetry={() => void settings.refetch()}>
                    {queryErrorMessage(settings.error, "Couldn't load settings.")}
                  </StateLine>
                )}
                {setShowThinking.error && (
                  <StateLine error>{setShowThinking.error.message}</StateLine>
                )}
              </>
            }
          >
            <SettingsRow
              label={
                <Label htmlFor="settings-show-thinking" className="settings-row-label">
                  Show thinking
                </Label>
              }
              note="The model's reasoning, in a block you can expand. Kept either way."
              noteId="settings-show-thinking-note"
            >
              <Switch
                id="settings-show-thinking"
                aria-describedby="settings-show-thinking-note"
                checked={settings.data?.showThinking ?? true}
                disabled={!settings.data}
                onCheckedChange={(on) => setShowThinking.mutate(on)}
              />
            </SettingsRow>
          </SettingsSection>
          <SettingsSection
            id="settings-model"
            title="Default model"
            description="New chats start on this, unless their notebook has its own."
            after={
              <>
                {note && <p className="settings-note settings-warning">{note}</p>}
                {setGlobal.error && <StateLine error>{setGlobal.error.message}</StateLine>}
              </>
            }
          >
            {shown ? (
              <ModelFields providers={providers} value={shown} onChange={choose} />
            ) : loadError ? (
              <div className="settings-row">
                <StateLine
                  error
                  onRetry={() => {
                    void settings.refetch()
                    void providersQuery.refetch()
                  }}
                >
                  {queryErrorMessage(loadError, "Couldn't load providers.")}
                </StateLine>
              </div>
            ) : (
              <div className="settings-row">
                <StateLine>
                  {loadingModels ? 'Checking providers…' : 'No agent CLI installed.'}
                </StateLine>
              </div>
            )}
          </SettingsSection>
          <BackgroundModelSection
            providers={providers}
            providersPending={providersQuery.isPending}
            providersError={providersQuery.error}
            onRetryProviders={() => void providersQuery.refetch()}
          />
          <AboutSection />
        </div>
      </DialogContent>
    </Dialog>
  )
}
