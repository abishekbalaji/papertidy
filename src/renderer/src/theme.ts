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

/**
 * The size of the app's controls (M19, D-042): the root font size, which
 * every rem-based size follows. Pages are drawn in pixels from their zoom,
 * so 100 % zoom stays the page's physical size.
 */
export function setUiScale(scale: number): void {
  document.documentElement.style.fontSize = scale === 1 ? '' : `${16 * scale}px`
}
