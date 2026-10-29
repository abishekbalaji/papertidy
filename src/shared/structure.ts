// Document structure (M16): bookmarks, attachments and layers (D-039).

/** A bookmark's place: child indexes from the top of the outline ([] is the outline itself). */
export type OutlinePath = readonly number[]

/** Where a new bookmark goes: a page and a page-space point (null keeps the reader's position). */
export interface BookmarkDest {
  readonly page: number
  readonly x: number | null
  readonly y: number | null
}

export interface NewBookmark {
  readonly title: string
  readonly dest: BookmarkDest
  readonly children?: readonly NewBookmark[]
  /** Shown expanded (when it has children). */
  readonly open?: boolean
}

/** Longest bookmark title Folio writes (longer ones are cut, as Acrobat does). */
export const MAX_TITLE = 500

export function cleanTitle(title: string): string {
  // Line breaks and other control characters don't belong in a title.
  const t = title
    // eslint-disable-next-line no-control-regex -- that's the point
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  return Array.from(t).slice(0, MAX_TITLE).join('')
}

const samePath = (a: OutlinePath, b: OutlinePath): boolean =>
  a.length === b.length && a.every((v, i) => b[i] === v)

/**
 * Where a dragged bookmark lands relative to another: before it, after it
 * (as siblings) or inside it (last child). Returns the parent's path as it
 * is now (the engine finds the parent before taking the item out) and the
 * index among the parent's children without the dragged item, or null when
 * it would land inside itself or not move.
 */
export function dropTarget(
  from: OutlinePath,
  over: OutlinePath,
  where: 'before' | 'after' | 'inside',
  childCount: number
): { parent: OutlinePath; index: number } | null {
  if (from.length <= over.length && from.every((v, i) => over[i] === v)) return null
  const parent = where === 'inside' ? over : over.slice(0, -1)
  let index = where === 'inside' ? childCount : (over[over.length - 1] ?? 0) + (where === 'after' ? 1 : 0)
  const fromIndex = from[from.length - 1] ?? 0
  if (samePath(from.slice(0, -1), parent)) {
    if (index > fromIndex) index--
    if (index === fromIndex) return null
  }
  return { parent, index }
}

/** The moved bookmark's path once `moveBookmark(from, parent, index)` is done (to keep it selected). */
export function pathAfterMove(from: OutlinePath, parent: OutlinePath, index: number): OutlinePath {
  const fromParent = from.slice(0, -1)
  const fromIndex = from[from.length - 1] ?? 0
  const p = [...parent]
  const k = fromParent.length
  // Taking the item out shifts a later sibling the new parent sits under.
  if (k < p.length && fromParent.every((v, i) => p[i] === v) && (p[k] ?? 0) > fromIndex)
    p[k] = (p[k] ?? 0) - 1
  return [...p, index]
}

/** An attachment: a document attachment by its name-tree key, or a file attachment annotation. */
export type AttachmentRef =
  | { readonly kind: 'document'; readonly key: string }
  | { readonly kind: 'annotation'; readonly page: number; readonly id: number }

export interface AttachmentInfo {
  readonly ref: AttachmentRef
  /** The annotation's page; null for a document attachment. */
  readonly page: number | null
  readonly name: string
  readonly description: string | null
  /** Bytes, as the file states it (null when it doesn't). */
  readonly size: number | null
  readonly mime: string | null
  /** ISO dates, when the file states them. */
  readonly created: string | null
  readonly modified: string | null
  /** False for a reference to an outside file (nothing to open or save). */
  readonly embedded: boolean
}

/** Adding a file over this size asks first. */
export const LARGE_ATTACHMENT = 100 * 1024 * 1024

/**
 * File types Folio never opens (answer 2): programs and scripts, which the
 * system would run rather than show. They can still be saved.
 */
export const NEVER_OPEN: ReadonlySet<string> = new Set([
  'exe',
  'com',
  'bat',
  'cmd',
  'msi',
  'msp',
  'scr',
  'pif',
  'cpl',
  'dll',
  'sys',
  'lnk',
  'url',
  'reg',
  'inf',
  'ps1',
  'psm1',
  'vbs',
  'vbe',
  'js',
  'jse',
  'mjs',
  'wsf',
  'wsh',
  'hta',
  'jar',
  'appref-ms',
  'application',
  'sh',
  'bash',
  'zsh',
  'csh',
  'command',
  'app',
  'pkg',
  'dmg',
  'run',
  'bin',
  'deb',
  'rpm',
  'appimage',
  'py',
  'pyw',
  'pl',
  'rb',
  'php',
  'scpt',
  'workflow',
  'action',
  'desktop',
  'iso',
  'img',
  'vhd',
  'vhdx'
])

/** Whether Folio may open a file of this name with its default app. */
export function mayOpen(name: string): boolean {
  const dot = name.lastIndexOf('.')
  if (dot <= 0 || dot === name.length - 1) return false
  return !NEVER_OPEN.has(name.slice(dot + 1).toLowerCase())
}

/** A layer (optional content group) as the layers panel lists it (M16). */
export interface LayerInfo {
  /** MuPDF's layer number; -1 for a group label (not a layer). */
  readonly index: number
  readonly name: string
  /** Nesting in the document's own order. */
  readonly depth: number
  /** The document locks it: shown, not toggled. */
  readonly locked: boolean
  /** Shown on screen now. */
  readonly visible: boolean
  /** The document's view usage decides (it can't be toggled for the screen). */
  readonly byUsage: boolean
  /** Printed unless the Print toggle says otherwise: the document's own print setting. */
  readonly printDefault: boolean
}
