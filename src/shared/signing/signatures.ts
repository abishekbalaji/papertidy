import type { AnnotColor } from '../engine-types'

/**
 * The signature library (M7): signatures and initials the user made, kept
 * in `userData/signatures` (encrypted with the OS keychain when it can be)
 * and placed on pages as stamps.
 */

export type SignatureKind = 'signature' | 'initials'
export type SignatureSource = 'draw' | 'type' | 'image'

export interface SignatureEntry {
  readonly id: string
  readonly kind: SignatureKind
  readonly source: SignatureSource
  /** Epoch ms. */
  readonly created: number
  /** Width / height, for laying out previews and the first placement. */
  readonly aspect: number
}

/**
 * What a signature looks like. Drawn ones stay vector strokes (crisp at any
 * size, in points inside a width × height box, y down); typed and imported
 * ones are PNG pictures with transparency (pixels at 4 per point).
 */
export type SignaturePayload =
  | {
      readonly type: 'strokes'
      readonly width: number
      readonly height: number
      readonly strokes: readonly (readonly (readonly [number, number])[])[]
      readonly color: AnnotColor
      readonly lineWidth: number
    }
  | { readonly type: 'image'; readonly width: number; readonly height: number; readonly png: Uint8Array }

/** What the library dialog and Preferences show. */
export interface SignatureLibrary {
  readonly entries: readonly SignatureEntry[]
  /** The files are encrypted (the setting is on and the OS can do it). */
  readonly encrypted: boolean
  /** Electron's safeStorage works here (on Linux it may not). */
  readonly encryptionAvailable: boolean
  /** The library is encrypted but can't be opened here (e.g. the keychain changed). */
  readonly locked: boolean
}

export const MAX_SIGNATURES = 40
export const MAX_SIGNATURE_PNG_BYTES = 8 * 1024 * 1024
const MAX_STROKES = 500
const MAX_POINTS = 50_000
const MAX_SIDE = 10_000

const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]

const num = (v: unknown, lo: number, hi: number): v is number =>
  typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi

/**
 * A payload from the renderer or from disk, checked field by field. Returns
 * a clean copy, or null when anything is off (wrong shape, too big, not a PNG).
 */
export function validatePayload(raw: unknown): SignaturePayload | null {
  if (raw === null || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  if (!num(r['width'], 1, MAX_SIDE) || !num(r['height'], 1, MAX_SIDE)) return null
  const width = r['width']
  const height = r['height']
  if (r['type'] === 'image') {
    const png = r['png']
    if (!(png instanceof Uint8Array) || png.byteLength > MAX_SIGNATURE_PNG_BYTES) return null
    if (!PNG_MAGIC.every((b, i) => png[i] === b)) return null
    return { type: 'image', width, height, png: new Uint8Array(png) }
  }
  if (r['type'] !== 'strokes') return null
  const color = r['color']
  if (
    !Array.isArray(color) ||
    ![1, 3, 4].includes(color.length) ||
    !color.every((c) => num(c, 0, 1)) ||
    !num(r['lineWidth'], 0.1, 50)
  )
    return null
  const strokes = r['strokes']
  if (!Array.isArray(strokes) || strokes.length === 0 || strokes.length > MAX_STROKES) return null
  let points = 0
  const clean: [number, number][][] = []
  for (const s of strokes) {
    if (!Array.isArray(s) || s.length === 0) return null
    points += s.length
    if (points > MAX_POINTS) return null
    const out: [number, number][] = []
    for (const p of s) {
      if (!Array.isArray(p) || p.length !== 2 || !num(p[0], -1, width + 1) || !num(p[1], -1, height + 1))
        return null
      out.push([p[0], p[1]])
    }
    clean.push(out)
  }
  return {
    type: 'strokes',
    width,
    height,
    strokes: clean,
    color: [...color],
    lineWidth: r['lineWidth']
  }
}

export const isSignatureKind = (v: unknown): v is SignatureKind => v === 'signature' || v === 'initials'
export const isSignatureSource = (v: unknown): v is SignatureSource =>
  v === 'draw' || v === 'type' || v === 'image'

/**
 * A drawn signature: strokes in pad units (y down) → a payload in points,
 * cropped to the ink with room for the line's width. Null when nothing was
 * drawn. Points are rounded to 0.01 pt.
 */
export function strokesPayload(
  strokes: readonly (readonly (readonly [number, number])[])[],
  ptPerUnit: number,
  lineWidth: number,
  color: AnnotColor
): SignaturePayload | null {
  const all = strokes.flat()
  if (all.length === 0) return null
  const xs = all.map((p) => p[0])
  const ys = all.map((p) => p[1])
  const pad = lineWidth
  const x0 = Math.min(...xs) * ptPerUnit - pad
  const y0 = Math.min(...ys) * ptPerUnit - pad
  const width = Math.max(1, Math.max(...xs) * ptPerUnit + pad - x0)
  const height = Math.max(1, Math.max(...ys) * ptPerUnit + pad - y0)
  const r = (v: number): number => Math.round(v * 100) / 100
  return {
    type: 'strokes',
    width: r(width),
    height: r(height),
    strokes: strokes
      .filter((s) => s.length > 0)
      .map((s) => s.map((p) => [r(p[0] * ptPerUnit - x0), r(p[1] * ptPerUnit - y0)] as [number, number])),
    color,
    lineWidth
  }
}

type P = readonly [number, number]

/**
 * The axis-aligned box of a w × h drawing turned `deg` clockwise about
 * `center` (page space, y down).
 */
export function turnedBox(center: P, w: number, h: number, deg: number): [number, number, number, number] {
  const t = (deg * Math.PI) / 180
  const W = Math.abs(w * Math.cos(t)) + Math.abs(h * Math.sin(t))
  const H = Math.abs(w * Math.sin(t)) + Math.abs(h * Math.cos(t))
  return [center[0] - W / 2, center[1] - H / 2, center[0] + W / 2, center[1] + H / 2]
}

/** The four corners of that drawing (top-left, top-right, bottom-right, bottom-left before turning). */
export function turnedCorners(center: P, w: number, h: number, deg: number): [number, number][] {
  const t = (deg * Math.PI) / 180
  const c = Math.cos(t)
  const s = Math.sin(t)
  return (
    [
      [-w / 2, -h / 2],
      [w / 2, -h / 2],
      [w / 2, h / 2],
      [-w / 2, h / 2]
    ] as const
  ).map(([x, y]) => [center[0] + x * c - y * s, center[1] + x * s + y * c])
}

/** A placed signature's size before turning, from its box, its aspect (w / h) and rotation. */
export function unturnedSize(
  rect: readonly number[],
  aspect: number,
  deg: number
): { readonly width: number; readonly height: number } {
  const t = (deg * Math.PI) / 180
  const h = ((rect[2] ?? 0) - (rect[0] ?? 0)) / (aspect * Math.abs(Math.cos(t)) + Math.abs(Math.sin(t)) || 1)
  return { width: aspect * h, height: h }
}

/** The pointer's direction from `center`, in degrees clockwise from straight up (page space, y down). */
export function pointerAngle(center: P, p: P): number {
  return (Math.atan2(p[0] - center[0], center[1] - p[1]) * 180) / Math.PI
}

/** Degrees in 0..360; with `snap`, to the nearest multiple of it. */
export function normalizeAngle(deg: number, snap = 0): number {
  const d = snap > 0 ? Math.round(deg / snap) * snap : Math.round(deg * 10) / 10
  return ((d % 360) + 360) % 360
}

/** How wide (pt) a signature first goes on the page: within 150 × 50, initials within 60 × 30. */
export function defaultSignatureWidth(kind: SignatureKind, aspect: number): number {
  const [w, h] = kind === 'initials' ? [60, 30] : [150, 50]
  return Math.min(w, h * aspect)
}
