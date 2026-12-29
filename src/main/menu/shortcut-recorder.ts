import type { WebContents } from 'electron'
import type { KeyPress } from '@shared/shortcuts'
import { MODIFIER_KEYS } from '@shared/shortcuts'

/**
 * Recording a shortcut in the editor (M19): while on, main takes each key
 * press before the menu sees it (so recording Ctrl+S doesn't save, on macOS
 * too, where menus act on keys before the page) and hands it to the
 * renderer. Off again after the first real key, on blur, or when asked.
 */
export class ShortcutRecorder {
  private target: WebContents | null = null

  start(contents: WebContents): void {
    this.target = contents
  }

  stop(): void {
    this.target = null
  }

  /** From before-input-event: true when the press was taken. */
  take(contents: WebContents, input: Electron.Input): boolean {
    if (this.target !== contents || input.type !== 'keyDown') return false
    const press: KeyPress = {
      key: input.key,
      code: input.code,
      ctrl: input.control,
      alt: input.alt,
      shift: input.shift,
      meta: input.meta
    }
    // Modifiers go through, so the page can show them held.
    if (MODIFIER_KEYS.has(input.key)) return false
    this.target = null
    if (!contents.isDestroyed()) contents.send('shortcuts:pressed', press)
    return true
  }
}

export const shortcutRecorder = new ShortcutRecorder()
