import { Monitor, Moon, Sun } from 'lucide-react'
import type { ThemePreference } from '../lib/theme.ts'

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
    <fieldset className="theme-switch">
      <legend className="sr-only">Theme</legend>
      {OPTIONS.map(({ value: option, label, Icon }) => {
        const checked = value === option
        return (
          <label
            key={option}
            title={`${label} theme`}
            className={
              checked ? 'theme-switch-option theme-switch-option--on' : 'theme-switch-option'
            }
          >
            <input
              type="radio"
              name="corvus-theme"
              value={option}
              checked={checked}
              onChange={() => onChange(option)}
            />
            <Icon size={13} aria-hidden="true" />
            <span className="sr-only">{label}</span>
          </label>
        )
      })}
    </fieldset>
  )
}
