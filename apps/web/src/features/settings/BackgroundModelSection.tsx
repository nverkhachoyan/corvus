import { choiceLabel } from '@corvus/shared/models'
import type { ProviderDto } from '@corvus/shared/providers'
import { useSetBackgroundModel, useSettings } from '../../api/settings.ts'
import { queryErrorMessage } from '../../api/status.ts'
import { StateLine } from '../../ui/StateLine.tsx'
import { ChoiceList, ModelFields } from '../chat/ModelFields.tsx'
import { SettingsSection } from './SettingsSection.tsx'
import { shownChoice } from './settings.logic.ts'

/** The model for overviews, podcast scripts and book fixes; unset, they use the chat default. */
export function BackgroundModelSection({
  providers,
  providersPending = false,
  providersError = null,
  onRetryProviders,
}: {
  providers: readonly ProviderDto[]
  providersPending?: boolean
  providersError?: unknown
  onRetryProviders?: () => void
}) {
  const settings = useSettings()
  const setBackground = useSetBackgroundModel()
  const saved = settings.data?.backgroundModel ?? null
  const chatChoice = settings.data?.resolved?.choice ?? null
  const shown = shownChoice(saved, chatChoice, providers)
  const savedMissing =
    saved !== null && !providers.some((p) => p.id === saved.provider && p.available)
  const loadError = settings.error ?? providersError

  return (
    <SettingsSection
      id="settings-background"
      title="Background work"
      description="Notebook overviews, podcast scripts and book fixes run on this."
      after={
        <>
          {savedMissing && shown && (
            <p className="settings-note settings-warning">
              {providers.find((p) => p.id === saved.provider)?.label ?? saved.provider} isn't
              installed · using {choiceLabel(shown, providers)}
            </p>
          )}
          {setBackground.error && <StateLine error>{setBackground.error.message}</StateLine>}
        </>
      }
    >
      {shown && chatChoice ? (
        <>
          <ChoiceList
            label="Background model"
            labelHidden
            layout="rows"
            value={saved ? 'own' : 'chat'}
            choices={[
              { value: 'chat', label: `Same as chat (${choiceLabel(chatChoice, providers)})` },
              { value: 'own', label: 'Choose a model' },
            ]}
            onChange={(next) => setBackground.mutate(next === 'own' ? shown : null)}
          />
          {saved && (
            <ModelFields
              providers={providers}
              value={shown}
              onChange={(next) => setBackground.mutate(next)}
            />
          )}
        </>
      ) : loadError ? (
        <div className="settings-row">
          <StateLine
            error
            onRetry={() => {
              void settings.refetch()
              onRetryProviders?.()
            }}
          >
            {queryErrorMessage(loadError, "Couldn't load providers.")}
          </StateLine>
        </div>
      ) : (
        <div className="settings-row">
          <StateLine>
            {settings.isPending || providersPending
              ? 'Checking providers…'
              : 'No agent CLI installed.'}
          </StateLine>
        </div>
      )}
    </SettingsSection>
  )
}
