import { describe, expect, it } from 'vitest'
import { fuzzyFilter, fuzzyScore } from '../../../src/shared/util/fuzzy'
import {
  acceleratorFromPress,
  displayAccelerator,
  isMenuAccelerator,
  normalizeAccelerator,
  sanitizeShortcuts,
  shortcutConflicts,
  type KeyPress
} from '../../../src/shared/shortcuts'

const labels = [
  'File › Save',
  'File › Save As…',
  'File › Save a Copy…',
  'Document › Pages › Rotate Page Right',
  'Document › Pages › Rotate Page Left',
  'View › Zoom › Fit Page',
  'Tools › Run Action…'
]

describe('fuzzyScore (M19)', () => {
  it('matches letters in order, any case; not otherwise', () => {
    expect(fuzzyScore('rpr', 'Rotate Page Right')).not.toBeNull()
    expect(fuzzyScore('ROTATE', 'Rotate Page Right')).not.toBeNull()
    expect(fuzzyScore('xyz', 'Rotate Page Right')).toBeNull()
    expect(fuzzyScore('rpr', 'Run Page')).toBeNull()
    expect(fuzzyScore('', 'anything')).toBe(0)
  })

  it('ranks substrings, then word starts', () => {
    expect(fuzzyFilter(labels, 'save as', (l) => l)[0]).toBe('File › Save As…')
    expect(fuzzyFilter(labels, 'rpr', (l) => l)[0]).toBe('Document › Pages › Rotate Page Right')
    expect(fuzzyFilter(labels, 'rpl', (l) => l)[0]).toBe('Document › Pages › Rotate Page Left')
    expect(fuzzyFilter(labels, 'fit', (l) => l)).toEqual(['View › Zoom › Fit Page'])
    expect(fuzzyFilter(labels, 'run', (l) => l)[0]).toBe('Tools › Run Action…')
  })

  it('keeps menu order for equal scores', () => {
    expect(fuzzyFilter(labels, 'file', (l) => l).slice(0, 3)).toEqual(labels.slice(0, 3))
  })
})

describe('displayAccelerator (M19)', () => {
  it('Windows and Linux spell it out', () => {
    expect(displayAccelerator('CmdOrCtrl+Shift+S', 'win32')).toBe('Ctrl+Shift+S')
    expect(displayAccelerator('Alt+Left', 'linux')).toBe('Alt+←')
    expect(displayAccelerator('CmdOrCtrl+=', 'win32')).toBe('Ctrl+=')
    expect(displayAccelerator('CmdOrCtrl+Plus', 'win32')).toBe('Ctrl++')
    expect(displayAccelerator('F3', 'win32')).toBe('F3')
    expect(displayAccelerator('Shift+F3', 'win32')).toBe('Shift+F3')
    expect(displayAccelerator('Delete', 'win32')).toBe('Delete')
    expect(displayAccelerator('CmdOrCtrl+k', 'win32')).toBe('Ctrl+K')
  })

  it('macOS uses symbols in its order', () => {
    expect(displayAccelerator('CmdOrCtrl+Shift+S', 'darwin')).toBe('⇧⌘S')
    expect(displayAccelerator('Cmd+Alt+V', 'darwin')).toBe('⌥⌘V')
    expect(displayAccelerator('Ctrl+Tab', 'darwin')).toBe('⌃⇥')
    expect(displayAccelerator('Alt+Left', 'darwin')).toBe('⌥←')
  })
})

describe('fuzzyFilter with names (M19)', () => {
  it('a match in the name ranks above one in its menus; tighter names first', () => {
    const items = [
      { path: 'View', label: 'Highlight Form Fields' },
      { path: 'Highlight tools', label: 'Pen' },
      { path: 'Comment tools', label: 'Highlight' }
    ]
    const ranked = fuzzyFilter(
      items,
      'highlight',
      (i) => `${i.path} › ${i.label}`,
      (i) => i.label
    )
    expect(ranked.map((i) => i.label)).toEqual(['Highlight', 'Highlight Form Fields', 'Pen'])
  })
})

const press = (key: string, code: string, mods: Partial<KeyPress> = {}): KeyPress => ({
  key,
  code,
  ctrl: false,
  alt: false,
  shift: false,
  meta: false,
  ...mods
})

describe('acceleratorFromPress (M19)', () => {
  it('Ctrl on Windows and Linux, Cmd on macOS, become CmdOrCtrl; letters from the physical key', () => {
    expect(acceleratorFromPress(press('s', 'KeyS', { ctrl: true, shift: true }), 'win32')).toBe(
      'CmdOrCtrl+Shift+S'
    )
    expect(acceleratorFromPress(press('S', 'KeyS', { meta: true, shift: true }), 'darwin')).toBe(
      'CmdOrCtrl+Shift+S'
    )
    expect(acceleratorFromPress(press('s', 'KeyS', { ctrl: true }), 'darwin')).toBe('Ctrl+S')
    expect(acceleratorFromPress(press('!', 'Digit1', { ctrl: true, shift: true }), 'linux')).toBe(
      'CmdOrCtrl+Shift+1'
    )
    expect(acceleratorFromPress(press('ArrowLeft', 'ArrowLeft', { alt: true }), 'win32')).toBe('Alt+Left')
    expect(acceleratorFromPress(press('F5', 'F5'), 'win32')).toBe('F5')
    expect(acceleratorFromPress(press('=', 'Equal', { ctrl: true }), 'win32')).toBe('CmdOrCtrl+=')
    expect(acceleratorFromPress(press('+', 'NumpadAdd', { ctrl: true }), 'win32')).toBe('CmdOrCtrl+Plus')
  })

  it('a modifier alone, Escape or an unknown key is not a shortcut', () => {
    expect(acceleratorFromPress(press('Control', 'ControlLeft', { ctrl: true }), 'win32')).toBeNull()
    expect(acceleratorFromPress(press('Escape', 'Escape'), 'win32')).toBeNull()
    expect(acceleratorFromPress(press('Unidentified', ''), 'win32')).toBeNull()
  })
})

describe('isMenuAccelerator and sanitizeShortcuts (M19)', () => {
  it('accepts every default kind of shortcut; refuses bare and Shift-only printable keys', () => {
    for (const ok of [
      'CmdOrCtrl+S',
      'CmdOrCtrl+Shift+S',
      'CmdOrCtrl+=',
      'CmdOrCtrl+-',
      'CmdOrCtrl+,',
      'Ctrl+Tab',
      'Ctrl+Shift+Tab',
      'Alt+Left',
      'F3',
      'Shift+F3',
      'Delete',
      'Cmd+Shift+Z',
      'CmdOrCtrl+Alt+I',
      'CmdOrCtrl+Plus'
    ])
      expect(isMenuAccelerator(ok), ok).toBe(true)
    for (const bad of [
      'S',
      'Shift+S',
      'Space',
      'Enter',
      'Hyper+S',
      'Ctrl+Ctrl+S',
      'CmdOrCtrl+Foo',
      'CmdOrCtrl+s'
    ])
      expect(isMenuAccelerator(bad), bad).toBe(false)
  })

  it('keeps only valid entries; tools take one letter; empty means none', () => {
    expect(
      sanitizeShortcuts({
        'view-zoom-in': 'CmdOrCtrl+Alt+I',
        'file-save': '',
        'tool:highlight': 'J',
        'tool:pen': 'Ctrl+P',
        'bad id!': 'CmdOrCtrl+B',
        'file-print': 'P',
        'file-open': 42
      })
    ).toEqual({ 'view-zoom-in': 'CmdOrCtrl+Alt+I', 'file-save': '', 'tool:highlight': 'J' })
    expect(sanitizeShortcuts([])).toBeNull()
    expect(sanitizeShortcuts(null)).toBeNull()
  })
})

describe('shortcutConflicts (M19)', () => {
  const current = {
    'file-save': 'CmdOrCtrl+S',
    'file-save-as': 'CmdOrCtrl+Shift+S',
    'edit-find': 'CmdOrCtrl+F',
    'tool:strikeout': 'K',
    'tool:highlight': 'H',
    'file-quit': null
  }
  it('finds the same shortcut however it is written, menu with menu and tool with tool', () => {
    expect(normalizeAccelerator('Shift+CmdOrCtrl+s', 'win32')).toBe(
      normalizeAccelerator('Ctrl+Shift+S', 'win32')
    )
    expect(shortcutConflicts('view-zoom-in', 'Shift+Ctrl+S', current, 'win32')).toEqual(['file-save-as'])
    expect(shortcutConflicts('file-save', 'CmdOrCtrl+S', current, 'win32')).toEqual([])
    expect(shortcutConflicts('tool:pen', 'k', current, 'win32')).toEqual(['tool:strikeout'])
    expect(shortcutConflicts('view-zoom-in', 'CmdOrCtrl+K', current, 'win32')).toEqual([])
    expect(shortcutConflicts('view-zoom-in', '', current, 'win32')).toEqual([])
  })
})
