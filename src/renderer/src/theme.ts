import type { ThemeSetting } from '@shared/ipc'
import { useUi } from './viewer/ui-store'

let current: ThemeSetting = 'system'
const media = window.matchMedia('(prefers-color-scheme: dark)')

function apply(): void {
  const dark = current === 'dark' || (current === 'system' && media.matches)
  document.documentElement.classList.toggle('dark', dark)
  document.documentElement.style.colorScheme = dark ? 'dark' : 'light'
  useUi.setState({ dark })
}

/** Applies the theme setting and follows the OS when it's "system". */
export function setTheme(theme: ThemeSetting): void {
  current = theme
  apply()
}

media.addEventListener('change', apply)
