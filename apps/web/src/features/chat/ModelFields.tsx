import './model-fields.css'
import { Radio } from '@base-ui/react/radio'
import { providerBrand } from '@corvus/client/models'
import { clampChoice, type ModelChoice } from '@corvus/shared/models'
import type { ProviderDto } from '@corvus/shared/providers'
import { type ReactNode, useId } from 'react'
import { Label } from '@/components/ui/label'
import { RadioGroup } from '@/components/ui/radio-group'
import { Switch } from '@/components/ui/switch'
import { BrandIcon } from '../../ui/BrandIcon.tsx'

type Choice = { value: string; label: string; note?: string; icon?: ReactNode }

/** One labelled group of choices. */
export function ChoiceList({
  label,
  value,
  choices,
  layout,
  onChange,
  labelHidden = false,
}: {
  label: string
  value: string
  choices: readonly Choice[]
  layout: 'rows' | 'pills'
  onChange: (next: string) => void
  /** When a heading above already says it. */
  labelHidden?: boolean
}) {
  const labelId = useId()
  return (
    <div className="mp-section">
      {/* Names the group through aria-labelledby; hidden so browse mode doesn't read it twice. */}
      <span id={labelId} className={labelHidden ? 'sr-only' : 'mp-label'} aria-hidden="true">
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
            {c.icon}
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
 * A model choice's fields (M19): Provider, Model, Effort and Fast mode, as the composer's chip,
 * the Settings dialog and a notebook's Default model… show them. Every change is clamped to
 * what the provider offers.
 */
export function ModelFields({
  providers,
  value,
  onChange,
}: {
  providers: readonly ProviderDto[]
  value: ModelChoice
  onChange: (next: ModelChoice) => void
}) {
  const fastId = useId()
  const provider = providers.find((p) => p.id === value.provider && p.available)
  if (!provider) return null
  const available = providers.filter((p) => p.available)
  const missing = providers.filter((p) => !p.available)
  const model =
    provider.models.find((m) => m.id === value.model) ??
    provider.models.find((m) => m.id === 'default')
  const efforts = model?.efforts ?? []
  const fastOffered = Boolean(model?.fastMode)

  function change(next: ModelChoice): void {
    const target = available.find((p) => p.id === next.provider)
    if (target) onChange(clampChoice(next, target))
  }

  return (
    <>
      {available.length > 1 && (
        <ChoiceList
          label="Provider"
          layout="pills"
          value={provider.id}
          choices={available.map((p) => ({
            value: p.id,
            label: p.label,
            icon: <ProviderMark providerId={p.id} />,
          }))}
          onChange={(id) => change({ ...value, provider: id, model: 'default' })}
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
          onChange={(id) => change({ ...value, model: id })}
        />
      )}
      {efforts.length > 0 && (
        <ChoiceList
          label="Effort"
          layout="pills"
          value={efforts.includes(value.effort) ? value.effort : 'default'}
          choices={[
            { value: 'default', label: 'Auto' },
            ...efforts.map((e) => ({ value: e, label: e })),
          ]}
          onChange={(effort) => change({ ...value, effort })}
        />
      )}
      {fastOffered && (
        <div className="mp-section mp-fast">
          <div className="mp-fast-text">
            <Label htmlFor={fastId} className="mp-row-label">
              Fast mode
            </Label>
            <span id={`${fastId}-note`} className="mp-row-note">
              {provider.fastModeUnavailable ?? 'Faster output at a higher cost'}
            </span>
          </div>
          <Switch
            id={fastId}
            aria-describedby={`${fastId}-note`}
            checked={value.fastMode}
            disabled={Boolean(provider.fastModeUnavailable)}
            onCheckedChange={(on) => change({ ...value, fastMode: on })}
          />
        </div>
      )}
      {missing.length > 0 && (
        <p className="mp-missing">Not installed: {missing.map((p) => p.label).join(', ')}</p>
      )}
    </>
  )
}

/** A provider's brand mark, when Corvus knows it. */
export function ProviderMark({ providerId, size }: { providerId: string; size?: number }) {
  const brand = providerBrand(providerId)
  return brand ? <BrandIcon brand={brand} size={size} /> : null
}
