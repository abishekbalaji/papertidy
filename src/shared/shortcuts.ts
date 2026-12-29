/** Key names as Electron accelerators spell them, shown more readably. */
const KEY_NAMES: Readonly<Record<string, readonly [win: string, mac: string]>> = {
  Left: ['←', '←'],
  Right: ['→', '→'],
  Up: ['↑', '↑'],
  Down: ['↓', '↓'],
  PageUp: ['Page Up', 'Page Up'],
  PageDown: ['Page Down', 'Page Down'],
  Delete: ['Delete', '⌦'],
  Backspace: ['Backspace', '⌫'],
  Return: ['Enter', '↩'],
  Enter: ['Enter', '↩'],
  Escape: ['Esc', 'Esc'],
  Esc: ['Esc', 'Esc'],
  Space: ['Space', 'Space'],
  Tab: ['Tab', '⇥'],
  Plus: ['+', '+']
}

const MODIFIERS: Readonly<Record<string, readonly [win: string, mac: string]>> = {
  cmdorctrl: ['Ctrl', '⌘'],
  commandorcontrol: ['Ctrl', '⌘'],
  cmd: ['Win', '⌘'],
  command: ['Win', '⌘'],
  super: ['Win', '⌘'],
  meta: ['Win', '⌘'],
  ctrl: ['Ctrl', '⌃'],
  control: ['Ctrl', '⌃'],
  alt: ['Alt', '⌥'],
  option: ['Alt', '⌥'],
  altgr: ['AltGr', '⌥'],
  shift: ['Shift', '⇧']
}

/** macOS order: ⌃⌥⇧⌘. */
const MAC_ORDER = ['⌃', '⌥', '⇧', '⌘']

/**
 * An Electron accelerator ("CmdOrCtrl+Shift+S") as people read it:
 * "Ctrl+Shift+S" on Windows and Linux, "⇧⌘S" on macOS (M19).
 */
export function displayAccelerator(accelerator: string, platform: string): string {
  const mac = platform === 'darwin'
  // "CmdOrCtrl++" is a plus key; split on "+" not followed by end.
  const parts = accelerator.split(/\+(?!$)/)
  const key = parts.pop() ?? ''
  const mods = parts.map((p) => MODIFIERS[p.toLowerCase()]?.[mac ? 1 : 0] ?? p)
  const shownKey = KEY_NAMES[key]?.[mac ? 1 : 0] ?? (key.length === 1 ? key.toUpperCase() : key)
  if (!mac) return [...mods, shownKey].join('+')
  mods.sort((a, b) => MAC_ORDER.indexOf(a) - MAC_ORDER.indexOf(b))
  return `${mods.join('')}${shownKey}`
}

/** A key press as main's before-input-event or a DOM keydown reports it. */
export interface KeyPress {
  readonly key: string
  readonly code: string
  readonly ctrl: boolean
  readonly alt: boolean
  readonly shift: boolean
  readonly meta: boolean
}

const PRESS_KEYS: Readonly<Record<string, string>> = {
  ArrowLeft: 'Left',
  ArrowRight: 'Right',
  ArrowUp: 'Up',
  ArrowDown: 'Down',
  PageUp: 'PageUp',
  PageDown: 'PageDown',
  Home: 'Home',
  End: 'End',
  Insert: 'Insert',
  Delete: 'Delete',
  Backspace: 'Backspace',
  Enter: 'Enter',
  Tab: 'Tab',
  ' ': 'Space',
  '+': 'Plus'
}

/** Keys that are only modifiers: recording waits for the real key. */
export const MODIFIER_KEYS: ReadonlySet<string> = new Set([
  'Control',
  'Alt',
  'Shift',
  'Meta',
  'AltGraph',
  'OS'
])

/**
 * The key part of an accelerator from a press. Letters and digits come from
 * the physical key (`code`), so Shift or a layout doesn't change "S" into "s"
 * or "1" into "!"; other printable keys from what the key types.
 */
function pressKey(p: KeyPress): string | null {
  const letter = /^Key([A-Z])$/.exec(p.code)
  if (letter) return letter[1] ?? null
  const digit = /^(?:Digit|Numpad)(\d)$/.exec(p.code)
  if (digit) return digit[1] ?? null
  if (/^F([1-9]|1\d|2[0-4])$/.test(p.key)) return p.key
  const named = PRESS_KEYS[p.key]
  if (named) return named
  if (p.key.length === 1 && /[\x21-\x7e]/.test(p.key)) return p.key
  return null
}

/**
 * The Electron accelerator for a key press (M19), or null for a press that
 * can't be one (a modifier alone, Escape, an unknown key). Ctrl on Windows
 * and Linux and Cmd on macOS become "CmdOrCtrl", so a shortcut moves between
 * systems.
 */
export function acceleratorFromPress(p: KeyPress, platform: string): string | null {
  if (MODIFIER_KEYS.has(p.key) || p.key === 'Escape') return null
  const key = pressKey(p)
  if (!key) return null
  const mac = platform === 'darwin'
  const mods: string[] = []
  if (mac ? p.meta : p.ctrl) mods.push('CmdOrCtrl')
  if (mac && p.ctrl) mods.push('Ctrl')
  if (!mac && p.meta) mods.push('Super')
  if (p.alt) mods.push('Alt')
  if (p.shift) mods.push('Shift')
  return [...mods, key].join('+')
}

const VALID_MODS = new Set(['cmdorctrl', 'ctrl', 'alt', 'shift', 'super', 'cmd'])

/** Keys a menu item may have without a modifier: function keys and Delete. */
const BARE_KEYS = /^(F([1-9]|1\d|2[0-4])|Delete)$/

/**
 * True for an accelerator PaperTidy accepts from the shortcut editor: known
 * modifiers, then one key; a bare key only for function keys and Delete
 * (a bare letter would stop typing in fields from reaching them).
 */
export function isMenuAccelerator(acc: string): boolean {
  if (acc.length > 40) return false
  const parts = acc.split(/\+(?!$)/)
  const key = parts.pop() ?? ''
  if (!parts.every((m) => VALID_MODS.has(m.toLowerCase()))) return false
  if (new Set(parts.map((m) => m.toLowerCase())).size !== parts.length) return false
  const keyOk =
    /^([A-Z0-9]|F([1-9]|1\d|2[0-4])|Left|Right|Up|Down|PageUp|PageDown|Home|End|Insert|Delete|Backspace|Enter|Tab|Space|Plus|[\x21-\x2a\x2c-\x2f\x3a-\x40\x5b-\x60\x7b-\x7e])$/.test(
      key
    )
  if (!keyOk) return false
  if (parts.length === 0) return BARE_KEYS.test(key)
  // Shift alone with a printable key just types a capital or a symbol.
  if (parts.every((m) => m.toLowerCase() === 'shift') && !BARE_KEYS.test(key) && !/^F/.test(key)) return false
  return true
}

/**
 * Menu items whose shortcut can't be changed (main applies, the editor shows
 * "Fixed"): Undo and Redo, which Windows and Linux handle in the page so
 * text fields keep their own, and the palette's and the shortcut editor's
 * own, so they can always be found.
 */
export const FIXED_SHORTCUTS: ReadonlySet<string> = new Set([
  'edit-undo',
  'edit-redo',
  'view-command-palette',
  'help-shortcuts'
])

/** A comment tool's single-key shortcut: one letter. */
export const isToolKey = (key: string): boolean => /^[A-Z]$/.test(key)

/** "tool:highlight", the settings key for a comment tool's shortcut. */
export const toolShortcutId = (tool: string): string => `tool:${tool}`

/**
 * The owner's shortcut changes (settings.shortcuts): a menu item id or
 * "tool:<id>" → its accelerator or tool key, '' for none. Anything else is
 * dropped.
 */
export function sanitizeShortcuts(v: unknown): Readonly<Record<string, string>> | null {
  if (v === null || typeof v !== 'object' || Array.isArray(v)) return null
  const out: Record<string, string> = {}
  for (const [id, acc] of Object.entries(v as Record<string, unknown>).slice(0, 500)) {
    if (typeof acc !== 'string' || !/^(tool:)?[a-z][\w-]{0,60}$/.test(id)) continue
    const tool = id.startsWith('tool:')
    if (acc === '' || (tool ? isToolKey(acc) : isMenuAccelerator(acc))) out[id] = acc
  }
  return out
}

/** The same shortcut, however it was written ("ctrl+shift+s" = "Shift+Ctrl+S"). */
export function normalizeAccelerator(acc: string, platform: string): string {
  const parts = acc.split(/\+(?!$)/)
  const key = (parts.pop() ?? '').toUpperCase()
  const mac = platform === 'darwin'
  const mods = parts
    .map((m) => {
      const l = m.toLowerCase()
      if (l === 'cmdorctrl' || l === 'commandorcontrol') return mac ? 'cmd' : 'ctrl'
      if (l === 'command') return 'cmd'
      if (l === 'control') return 'ctrl'
      if (l === 'option') return 'alt'
      if (l === 'super' || l === 'meta') return mac ? 'cmd' : 'super'
      return l
    })
    .sort()
  return [...mods, key].join('+')
}

/** Which other ids already use `acc` (menu items with menu items; tools with tools). */
export function shortcutConflicts(
  id: string,
  acc: string,
  current: Readonly<Record<string, string | null>>,
  platform: string
): string[] {
  if (!acc) return []
  const tool = id.startsWith('tool:')
  const want = tool ? acc.toUpperCase() : normalizeAccelerator(acc, platform)
  return Object.entries(current)
    .filter(([other, a]) => other !== id && a && other.startsWith('tool:') === tool)
    .filter(([, a]) => (tool ? (a ?? '').toUpperCase() : normalizeAccelerator(a ?? '', platform)) === want)
    .map(([other]) => other)
}
