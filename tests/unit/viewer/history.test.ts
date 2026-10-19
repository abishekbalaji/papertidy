import { describe, expect, it } from 'vitest'
import { ViewHistory } from '../../../src/renderer/src/viewer/core/history'

const at = (page: number, fraction = 0) => ({ page, fraction })

describe('ViewHistory', () => {
  it('goes back and forward like a browser', () => {
    const h = new ViewHistory()
    expect(h.canGoBack()).toBe(false)
    h.push(at(0)) // jump 0 → 10
    h.push(at(10)) // jump 10 → 50
    expect(h.goBack(at(50))).toEqual(at(10))
    expect(h.goBack(at(10))).toEqual(at(0))
    expect(h.goBack(at(0))).toBeNull()
    expect(h.goForward(at(0))).toEqual(at(10))
    expect(h.goForward(at(10))).toEqual(at(50))
    expect(h.canGoForward()).toBe(false)
  })

  it('a new jump clears the forward stack', () => {
    const h = new ViewHistory()
    h.push(at(0))
    h.goBack(at(10))
    expect(h.canGoForward()).toBe(true)
    h.push(at(0))
    expect(h.canGoForward()).toBe(false)
  })

  it('ignores duplicate pushes and caps its size', () => {
    const h = new ViewHistory(3)
    h.push(at(1, 0.5))
    h.push(at(1, 0.501))
    h.goBack(at(9))
    expect(h.canGoBack()).toBe(false)
    const capped = new ViewHistory(3)
    for (let i = 0; i < 10; i++) capped.push(at(i))
    let n = 0
    while (capped.goBack(at(99))) n++
    expect(n).toBe(3)
  })
})
