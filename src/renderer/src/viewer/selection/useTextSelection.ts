import { useEffect, type RefObject } from 'react'
import type { PageSize } from '@shared/engine-types'
import { pixelToPage, type Point } from '@shared/geometry'
import { hitTest, wordRange, type TextPos } from '@shared/text'
import { CSS_PX_PER_PT, visiblePages, type DocLayout } from '../core/layout'
import type { RenderService } from '../render-service'
import { loadPageText, peekPageText, selection } from './selection'

const START_TOLERANCE_PT = 24
const AUTOSCROLL_EDGE_PX = 32
const WORD_CHAR = /[\p{L}\p{N}_'’-]/u

interface Live {
  readonly layout: DocLayout | null
  readonly sizes: readonly PageSize[]
}

/**
 * Text selection with the pointer in the page area: click-drag across lines
 * and pages (auto-scrolling near the edges), double-click a word, triple-click
 * a line; an I-beam cursor over text.
 */
export function useTextSelection(
  scrollRef: RefObject<HTMLDivElement | null>,
  docId: string,
  render: RenderService,
  live: () => Live
): void {
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    let dragging = false
    // PointerEvent.detail is always 0 in Chromium, so count clicks ourselves.
    let lastDown = { t: 0, x: 0, y: 0, count: 0 }
    let last = { x: 0, y: 0 }
    let raf = 0

    /** The page under (or, if `nearest`, closest to) a client point, and the point in its page space. */
    const locate = (cx: number, cy: number, nearest: boolean): { page: number; pt: Point } | null => {
      const { layout, sizes } = live()
      if (!layout) return null
      const rect = el.getBoundingClientRect()
      const x = cx - rect.left + el.scrollLeft
      const y = cy - rect.top + el.scrollTop
      let best: { page: number; d: number } | null = null
      for (const page of visiblePages(layout, el.scrollTop, el.clientHeight, el.clientHeight)) {
        const b = layout.pages[page]
        if (!b) continue
        const dx = x < b.x ? b.x - x : x > b.x + b.width ? x - b.x - b.width : 0
        const dy = y < b.y ? b.y - y : y > b.y + b.height ? y - b.y - b.height : 0
        const d = dy * 4 + dx
        if (d === 0 || (nearest && (!best || d < best.d))) best = { page, d }
        if (d === 0) break
      }
      if (!best) return null
      const b = layout.pages[best.page]
      const size = sizes[best.page]
      if (!b || !size) return null
      const view = {
        pageBounds: [0, 0, size.width, size.height] as const,
        scale: layout.options.zoom * CSS_PX_PER_PT,
        rotation: layout.options.rotation
      }
      return { page: best.page, pt: pixelToPage([x - b.x, y - b.y], view) }
    }

    const posAt = (
      cx: number,
      cy: number,
      maxDist: number,
      nearest: boolean
    ): (TextPos & { onText: boolean }) | null => {
      const hit = locate(cx, cy, nearest)
      if (!hit) return null
      const text = peekPageText(docId, hit.page)
      if (!text) {
        void loadPageText(render, docId, hit.page)
        return null
      }
      const h = hitTest(text.lines, hit.pt, maxDist)
      return h ? { page: hit.page, line: h.line, char: h.char, onText: h.distance === 0 } : null
    }

    const extend = (): void => {
      const p = posAt(last.x, last.y, Infinity, true)
      if (p) selection.setFocus({ page: p.page, line: p.line, char: p.char })
    }

    // Auto-scroll while dragging above/below the page area.
    const tick = (): void => {
      if (!dragging) return
      const r = el.getBoundingClientRect()
      const dy =
        last.y < r.top + AUTOSCROLL_EDGE_PX
          ? last.y - (r.top + AUTOSCROLL_EDGE_PX)
          : last.y > r.bottom - AUTOSCROLL_EDGE_PX
            ? last.y - (r.bottom - AUTOSCROLL_EDGE_PX)
            : 0
      if (dy !== 0) {
        el.scrollTop += Math.max(-60, Math.min(60, dy / 2))
        extend()
      }
      raf = requestAnimationFrame(tick)
    }

    const onDown = (e: PointerEvent): void => {
      if (e.button !== 0 || (e.target as Element).closest('a, button, input')) return
      // Clicks on the scroller's own scrollbars (offsetX/Y would be relative to the page slot).
      const r = el.getBoundingClientRect()
      if (e.clientX - r.left >= el.clientWidth || e.clientY - r.top >= el.clientHeight) return
      const p = posAt(e.clientX, e.clientY, START_TOLERANCE_PT, false)
      if (!p) {
        selection.clear()
        return
      }
      e.preventDefault()
      el.focus({ preventScroll: true })
      const now = performance.now()
      const repeat = now - lastDown.t < 500 && Math.hypot(e.clientX - lastDown.x, e.clientY - lastDown.y) < 5
      lastDown = { t: now, x: e.clientX, y: e.clientY, count: repeat ? lastDown.count + 1 : 1 }
      const clicks = lastDown.count
      const line = peekPageText(docId, p.page)?.lines[p.line]
      if (clicks === 2 && line) {
        let c = p.char
        if ((c >= line.text.length || !WORD_CHAR.test(line.text[c] ?? '')) && c > 0) c--
        const [s, en] = wordRange(line.text, c)
        selection.set(docId, { ...p, char: s }, { ...p, char: en })
        return
      }
      if (clicks >= 3 && line) {
        selection.set(docId, { ...p, char: 0 }, { ...p, char: line.text.length })
        return
      }
      const at = { page: p.page, line: p.line, char: p.char }
      selection.set(docId, at, at)
      dragging = true
      last = { x: e.clientX, y: e.clientY }
      el.setPointerCapture(e.pointerId)
      raf = requestAnimationFrame(tick)
    }

    const onMove = (e: PointerEvent): void => {
      if (dragging) {
        last = { x: e.clientX, y: e.clientY }
        extend()
        return
      }
      if (e.buttons !== 0) return
      const p = posAt(e.clientX, e.clientY, 0, false)
      el.style.cursor = p?.onText === true ? 'text' : ''
    }

    const onUp = (e: PointerEvent): void => {
      if (!dragging) return
      dragging = false
      cancelAnimationFrame(raf)
      if (el.hasPointerCapture(e.pointerId)) el.releasePointerCapture(e.pointerId)
    }

    el.addEventListener('pointerdown', onDown)
    el.addEventListener('pointermove', onMove)
    el.addEventListener('pointerup', onUp)
    el.addEventListener('pointercancel', onUp)
    return () => {
      cancelAnimationFrame(raf)
      el.removeEventListener('pointerdown', onDown)
      el.removeEventListener('pointermove', onMove)
      el.removeEventListener('pointerup', onUp)
      el.removeEventListener('pointercancel', onUp)
    }
  }, [scrollRef, docId, render, live])
}
