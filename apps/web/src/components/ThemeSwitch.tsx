import { Toggle } from '@base-ui/react/toggle'
import { ToggleGroup } from '@base-ui/react/toggle-group'
import { Monitor, Moon, Sun } from 'lucide-react'
import type { ThemePreference } from '../lib/theme.ts'
import { Hint } from './Hint.tsx'

const OPTIONS = [
  { value: 'system', label: 'System', Icon: Monitor },
  { value: 'light', label: 'Light', Icon: Sun },
  { value: 'dark', label: 'Dark', Icon: Moon },
] as const

type ThemeSwitchProps = {
  value: ThemePreference
  onChange: (next: ThemePreference) => void
}

export function ThemeSwitch({ value, onChange }: ThemeSwitchProps) {
  return (
    <ToggleGroup
      className="theme-switch"
      aria-label="Theme"
      value={[value]}
      onValueChange={(next) => {
        const picked = next[0]
        if (picked === 'system' || picked === 'light' || picked === 'dark') {
          onChange(picked)
        }
      }}
    >
      {OPTIONS.map(({ value: option, label, Icon }) => (
        <Hint key={option} label={`${label} theme`} side="top">
          <Toggle value={option} aria-label={`${label} theme`} className="theme-switch-option">
            <Icon size={13} aria-hidden="true" />
          </Toggle>
        </Hint>
      ))}
    </ToggleGroup>
  )
}
