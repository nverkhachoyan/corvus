import './choice-group.css'
import { Radio } from '@base-ui/react/radio'
import { Check } from 'lucide-react'
import { RadioGroup } from '@/components/ui/radio-group'

export type Option<T extends string> = { value: T; label: string }

/** A row of pill-shaped radio buttons; the chosen one shows a check. */
export function ChoiceGroup<T extends string>({
  name,
  legend,
  options,
  value,
  onChange,
}: {
  name: string
  legend: string
  options: readonly Option<T>[]
  value: T
  onChange: (next: T) => void
}) {
  const labelId = `${name}-label`
  return (
    <div className="choice-field">
      <span id={labelId} className="choice-legend">
        {legend}
      </span>
      <RadioGroup
        className="choice-group"
        aria-labelledby={labelId}
        name={name}
        value={value}
        onValueChange={(next) => {
          const picked = options.find((o) => o.value === next)
          if (picked) onChange(picked.value)
        }}
      >
        {options.map((option) => {
          const on = option.value === value
          return (
            <Radio.Root
              key={option.value}
              value={option.value}
              className={on ? 'choice choice--on' : 'choice'}
            >
              {on && <Check size={13} aria-hidden="true" />}
              <span>{option.label}</span>
            </Radio.Root>
          )
        })}
      </RadioGroup>
    </div>
  )
}
