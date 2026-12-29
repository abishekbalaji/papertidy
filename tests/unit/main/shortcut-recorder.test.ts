import { describe, expect, it } from 'vitest'
import { ShortcutRecorder } from '../../../src/main/menu/shortcut-recorder'

/** Just what the recorder uses of a WebContents. */
function contents(): { sent: unknown[]; wc: Electron.WebContents } {
  const sent: unknown[] = []
  const wc = { isDestroyed: () => false, send: (_c: string, p: unknown) => sent.push(p) }
  return { sent, wc: wc as unknown as Electron.WebContents }
}
const input = (key: string, code: string, mods: Partial<Electron.Input> = {}): Electron.Input =>
  ({
    type: 'keyDown',
    key,
    code,
    control: false,
    alt: false,
    shift: false,
    meta: false,
    ...mods
  }) as Electron.Input

describe('ShortcutRecorder (M19)', () => {
  it('takes the first real key press from the recording window, before the menu; then stops', () => {
    const r = new ShortcutRecorder()
    const a = contents()
    const b = contents()
    expect(r.take(a.wc, input('s', 'KeyS', { control: true }))).toBe(false)
    r.start(a.wc)
    expect(r.take(b.wc, input('s', 'KeyS', { control: true }))).toBe(false)
    expect(r.take(a.wc, input('Control', 'ControlLeft', { control: true }))).toBe(false)
    expect(r.take(a.wc, { ...input('s', 'KeyS'), type: 'keyUp' })).toBe(false)
    expect(r.take(a.wc, input('s', 'KeyS', { control: true }))).toBe(true)
    expect(a.sent).toEqual([{ key: 's', code: 'KeyS', ctrl: true, alt: false, shift: false, meta: false }])
    expect(r.take(a.wc, input('p', 'KeyP', { control: true }))).toBe(false)
  })

  it('stop() lets presses through again', () => {
    const r = new ShortcutRecorder()
    const a = contents()
    r.start(a.wc)
    r.stop()
    expect(r.take(a.wc, input('Escape', 'Escape'))).toBe(false)
    expect(a.sent).toEqual([])
  })
})
