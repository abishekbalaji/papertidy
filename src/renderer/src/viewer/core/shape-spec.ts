import type { AnnotColor, AnnotSpec, ShapePoint } from '@shared/engine-types'
import { dedupeVertices, dragBox, snap45, tooSmall } from '@shared/annotations/shapes'

export type ShapeTool = 'rect' | 'ellipse' | 'line' | 'arrow' | 'polyline' | 'polygon'

export interface ShapeStyle {
  readonly author: string
  readonly color: AnnotColor
  readonly width: number
  readonly fill: AnnotColor
  readonly opacity: number
}

/** Below this size (page units) a drag counts as a click and draws nothing. */
export const MIN_SHAPE = 3

/** The end point of a drag, constrained with Shift: 45° for lines; squares and circles are dragBox's job. */
export function constrain(tool: ShapeTool, start: ShapePoint, p: ShapePoint, shift: boolean): ShapePoint {
  if (!shift) return p
  if (tool === 'line' || tool === 'arrow' || tool === 'polyline' || tool === 'polygon')
    return snap45(start, p)
  return p
}

/**
 * The annotation a finished drag (rect, ellipse, line, arrow) or click
 * sequence (polyline, polygon) makes; null if it's too small or has too few
 * points to be meant.
 */
export function shapeSpec(
  tool: ShapeTool,
  points: readonly ShapePoint[],
  end: ShapePoint | null,
  shift: boolean,
  style: ShapeStyle
): AnnotSpec | null {
  const base = { author: style.author, color: style.color, opacity: style.opacity, borderWidth: style.width }
  const start = points[0]
  if (!start) return null
  switch (tool) {
    case 'rect':
    case 'ellipse': {
      if (!end) return null
      const rect = dragBox(start, end, shift)
      if (tooSmall(rect, MIN_SHAPE)) return null
      return { ...base, type: tool === 'rect' ? 'Square' : 'Circle', rect, interiorColor: style.fill }
    }
    case 'line':
    case 'arrow': {
      if (!end) return null
      const to = constrain(tool, start, end, shift)
      if (Math.hypot(to[0] - start[0], to[1] - start[1]) < MIN_SHAPE) return null
      return {
        ...base,
        type: 'Line',
        line: [start, to],
        lineEndings: { start: 'None', end: tool === 'arrow' ? 'OpenArrow' : 'None' }
      }
    }
    case 'polyline':
    case 'polygon': {
      const vertices = dedupeVertices(points, MIN_SHAPE / 2)
      const needed = tool === 'polygon' ? 3 : 2
      if (vertices.length < needed) return null
      return {
        ...base,
        type: tool === 'polygon' ? 'Polygon' : 'PolyLine',
        vertices,
        interiorColor: tool === 'polygon' ? style.fill : []
      }
    }
  }
}
