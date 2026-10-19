import { describe, expect, it } from 'vitest'
import { sanitizeMenuState } from '../../../src/main/menu-state'

describe('sanitizeMenuState (renderer → main)', () => {
  it('accepts labels and nulls', () => {
    expect(sanitizeMenuState({ undoLabel: 'Rotate Page', redoLabel: null })).toEqual({
      undoLabel: 'Rotate Page',
      redoLabel: null
    })
  })

  it('strips control characters and mnemonics, trims and caps the length', () => {
    const s = sanitizeMenuState({ undoLabel: '\u0007Ro&tate\n Page ', redoLabel: 'x'.repeat(200) })
    expect(s?.undoLabel).toBe('Rotate Page')
    expect(s?.redoLabel).toHaveLength(60)
    expect(sanitizeMenuState({ undoLabel: '&&', redoLabel: null })?.undoLabel).toBeNull()
  })

  it('rejects anything else', () => {
    for (const bad of [null, 'x', 3, {}, { undoLabel: 1, redoLabel: null }, { undoLabel: null }]) {
      expect(sanitizeMenuState(bad)).toBeNull()
    }
  })
})
