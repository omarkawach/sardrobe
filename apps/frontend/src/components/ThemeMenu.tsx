import { Menu } from '@sardrobe/react-components'
import { Check, ChevronDown, Monitor, Moon, Sun, SunMoon } from 'lucide-react'
import { useSyncExternalStore } from 'react'

const options = {
  system: { label: 'System', Icon: Monitor },
  light: { label: 'Light', Icon: Sun },
  dark: { label: 'Dark', Icon: Moon },
}

function preference() {
  const value = document.documentElement.dataset.themePreference
  return value === 'light' || value === 'dark' ? value : 'system'
}

function subscribe(update: () => void) {
  document.addEventListener('sardrobe:theme-updated', update)
  return () => document.removeEventListener('sardrobe:theme-updated', update)
}

// The footer renders this as static HTML. Shared galleries mount it in React.
// BaseLayout handles changes and keeps native selectors in sync across tabs.
export function ThemeSelect() {
  return (
    <label className="theme-trigger">
      <SunMoon size={17} strokeWidth={1.5} aria-hidden="true" />
      <select aria-label="Theme" data-theme-select="" ref={element => {
        if (element) element.value = preference()
      }}>
        {Object.entries(options).map(([value, { label }]) => <option key={value} value={value}>{label}</option>)}
      </select>
      <ChevronDown size={14} aria-hidden="true" />
    </label>
  )
}

function change(value: string) {
  document.dispatchEvent(new CustomEvent('sardrobe:theme', { detail: value }))
}

export function ThemeToggle() {
  return (
    <button
      type="button"
      className="theme-toggle"
      onClick={() => change(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark')}
    >
      <span className="theme-toggle__dark" title="Switch to dark theme">
        <Moon size={19} strokeWidth={1.5} aria-hidden="true" />
        <span className="sr-only">Switch to dark theme</span>
      </span>
      <span className="theme-toggle__light" title="Switch to light theme">
        <Sun size={19} strokeWidth={1.5} aria-hidden="true" />
        <span className="sr-only">Switch to light theme</span>
      </span>
    </button>
  )
}

export function ThemeMenu() {
  const selected = useSyncExternalStore(subscribe, preference, () => 'system' as const)

  return (
    <Menu.Group>
      <Menu.GroupLabel>Theme</Menu.GroupLabel>
      <Menu.RadioGroup
        className="theme-options"
        aria-label="Theme"
        onKeyDown={event => {
          // The account menu uses Up/Down. Also support this row's visual order.
          if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
          const items = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('[role="menuitemradio"]'))
          const index = items.indexOf(document.activeElement as HTMLElement)
          if (index < 0) return
          event.preventDefault()
          event.stopPropagation()
          const step = event.key === 'ArrowRight' ? 1 : -1
          items[(index + step + items.length) % items.length].focus()
        }}
        value={selected}
        onValueChange={change}
      >
        {Object.entries(options).map(([value, { label, Icon }]) => (
          <Menu.RadioItem key={value} value={value} closeOnClick={false}>
            <Icon size={17} strokeWidth={1.5} aria-hidden="true" />
            {label}
            {selected === value && <Check className="theme-options__check" size={13} aria-hidden="true" />}
          </Menu.RadioItem>
        ))}
      </Menu.RadioGroup>
    </Menu.Group>
  )
}
