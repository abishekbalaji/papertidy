import { beforeEach, describe, expect, it } from 'vitest'
import { organizer, useOrganizer } from '../../../src/renderer/src/viewer/core/organizer-store'

const pages = () => useOrganizer.getState().pages

describe('organizer selection (M5)', () => {
  beforeEach(() => {
    organizer.forgetDoc('d')
    organizer.setOpen('d', true, 0)
  })

  it('click, Ctrl+click and Shift+click', () => {
    organizer.click('d', 2, { toggle: false, range: false })
    organizer.click('d', 5, { toggle: false, range: true })
    expect(pages()).toEqual([2, 3, 4, 5])
    organizer.click('d', 3, { toggle: true, range: false })
    expect(pages()).toEqual([2, 4, 5])
    // Shift+click extends from the last Ctrl+clicked page.
    organizer.click('d', 1, { toggle: false, range: true })
    expect(pages()).toEqual([1, 2, 3])
    organizer.click('d', 7, { toggle: true, range: true })
    expect(pages()).toEqual([1, 2, 3, 4, 5, 6, 7])
  })

  it('arrow keys move the focus; Shift extends from the anchor', () => {
    organizer.select('d', [4])
    organizer.moveFocus('d', 1, 10, true)
    organizer.moveFocus('d', 1, 10, true)
    expect(pages()).toEqual([4, 5, 6])
    organizer.moveFocus('d', -5, 10, true)
    expect(pages()).toEqual([1, 2, 3, 4])
    organizer.moveFocus('d', 100, 10, false)
    expect(pages()).toEqual([9])
  })

  it('the selection follows its pages through a page operation', () => {
    organizer.select('d', [1, 3])
    // Page 0 deleted, pages moved: old 3 is now 0, old 1 is now 2.
    organizer.pagesMoved('d', [3, 2, 1])
    expect(pages()).toEqual([0, 2])
    // Pages that went are dropped from it.
    organizer.pagesMoved('d', [1])
    expect(pages()).toEqual([])
  })

  it('selections belong to one document', () => {
    organizer.select('d', [2])
    expect(organizer.selected('other')).toEqual([])
    organizer.forgetDoc('d')
    expect(organizer.isOpen('d')).toBe(false)
    expect(organizer.selected('d')).toEqual([])
  })
})
