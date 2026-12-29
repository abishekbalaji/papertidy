// Actions (M18, D-041): named lists of steps run on files, from the app's
// batch run, the watch folder and the CLI. Steps use the same settings the
// app's own dialogs build. Passwords for the Security step are asked when
// an Action runs and never stored.

import {
  ANCHORS,
  SLOTS,
  type Anchor,
  type BatesSpec,
  type Slot,
  type TextLook
} from '../document/decorations'
import { STANDARD_FAMILIES, type FontRef } from '../text/fonts'
import {
  DEFAULT_OPTIMIZE_SETTINGS,
  sanitizeOptimizeSettings,
  type OptimizeSettings
} from '../convert/optimize'
import type { SanitizeOptions } from '../redaction/redaction'
import {
  ALL_PERMISSIONS,
  type EncryptionMethod,
  type Permissions,
  type PrintAllowed
} from '../document/security'

export interface OcrStep {
  readonly kind: 'ocr'
  readonly languages: readonly string[]
  /** Replace invisible text layers already there; without it, pages with text are left alone. */
  readonly redo: boolean
  readonly deskew: boolean
  readonly autoRotate: boolean
  readonly contrast: boolean
}

export interface WatermarkStep {
  readonly kind: 'watermark'
  /** Text in the given look, or a picture (`image`: PNG or JPEG, base64) at a share of the page width. */
  readonly text: string | null
  readonly look: TextLook
  readonly image: string | null
  readonly imageScale: number
  readonly opacity: number
  readonly rotation: number
  readonly anchor: Anchor
  readonly behind: boolean
}

export interface PageTextStep {
  /** Headers and footers (page numbers are a template: "Page {page} of {total}"), or Bates numbers. */
  readonly kind: 'headerFooter' | 'bates'
  readonly slots: Readonly<Partial<Record<Slot, string>>>
  readonly look: TextLook
  readonly margin: number
  /** Bates: the first number (counting on from file to file), prefix, suffix, digits. */
  readonly bates: BatesSpec | null
}

export type ActionStep =
  | OcrStep
  | { readonly kind: 'optimize'; readonly settings: OptimizeSettings }
  | WatermarkStep
  | PageTextStep
  | { readonly kind: 'flatten'; readonly annotations: boolean; readonly forms: boolean }
  | { readonly kind: 'sanitize'; readonly options: SanitizeOptions }
  | {
      readonly kind: 'security'
      readonly method: EncryptionMethod
      /** Ask for an open password when the Action runs. */
      readonly openPassword: boolean
      /** Ask for a permissions password (restrictions apply only with one). */
      readonly permissionsPassword: boolean
      readonly permissions: Permissions
    }

export type StepKind = ActionStep['kind']

export interface Action {
  readonly id: string
  readonly name: string
  readonly steps: readonly ActionStep[]
}

export const STEP_LABELS: Readonly<Record<StepKind, string>> = {
  ocr: 'Recognize text (OCR)',
  optimize: 'Optimize file size',
  watermark: 'Watermark',
  headerFooter: 'Header & footer / page numbers',
  bates: 'Bates numbering',
  flatten: 'Flatten',
  sanitize: 'Remove hidden information',
  security: 'Security (encrypt)'
}

export const MAX_STEPS = 20
export const MAX_IMAGE_BASE64 = 14_000_000

const HELVETICA: TextLook = { font: { kind: 'standard', name: 'Helvetica' }, size: 12, color: [0, 0, 0] }

/** A new step of a kind, with PaperTidy's defaults. */
export function newStep(kind: StepKind): ActionStep {
  switch (kind) {
    case 'ocr':
      return { kind, languages: ['eng'], redo: false, deskew: true, autoRotate: true, contrast: false }
    case 'optimize':
      return { kind, settings: DEFAULT_OPTIMIZE_SETTINGS }
    case 'watermark':
      return {
        kind,
        text: 'DRAFT',
        look: {
          ...HELVETICA,
          font: { kind: 'standard', name: 'Helvetica-Bold' },
          size: 72,
          color: [0.8, 0, 0]
        },
        image: null,
        imageScale: 0.5,
        opacity: 0.3,
        rotation: 45,
        anchor: 'center',
        behind: false
      }
    case 'headerFooter':
      return {
        kind,
        slots: { footerCenter: 'Page {page} of {total}' },
        look: { ...HELVETICA, size: 10 },
        margin: 36,
        bates: null
      }
    case 'bates':
      return {
        kind,
        slots: { footerRight: '{bates}' },
        look: { ...HELVETICA, size: 10 },
        margin: 36,
        bates: { prefix: 'DOC', suffix: '', start: 1, digits: 6 }
      }
    case 'flatten':
      return { kind, annotations: true, forms: true }
    case 'sanitize':
      return {
        kind,
        options: {
          metadata: true,
          hiddenText: false,
          attachments: true,
          scripts: true,
          comments: false,
          hiddenLayers: true
        }
      }
    case 'security':
      return {
        kind,
        method: 'aes-256',
        openPassword: true,
        permissionsPassword: false,
        permissions: ALL_PERMISSIONS
      }
  }
}

// --- checking what comes from disk, IPC or the command line -------------------

type Raw = Record<string, unknown>
const obj = (v: unknown): Raw | null =>
  v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Raw) : null
const bool = (v: unknown): boolean | null => (typeof v === 'boolean' ? v : null)
const num = (v: unknown, lo: number, hi: number): number | null =>
  typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi ? v : null
const str = (v: unknown, max: number): string | null => (typeof v === 'string' && v.length <= max ? v : null)

function font(v: unknown): FontRef | null {
  const f = obj(v)
  if (!f) return null
  if (f.kind === 'standard') {
    const names = STANDARD_FAMILIES.flatMap((fam) => [fam.regular, fam.bold, fam.italic, fam.boldItalic])
    const hit = names.find((n) => n?.kind === 'standard' && n.name === f.name)
    return hit ?? null
  }
  if (f.kind === 'bundled' && typeof f.id === 'string' && /^noto-[a-z-]+$/.test(f.id))
    return { kind: 'bundled', id: f.id as never }
  if (f.kind === 'system') {
    const path = str(f.path, 1000)
    const index = num(f.index, 0, 1000)
    const ps = str(f.postscriptName, 200)
    if (path !== null && index !== null && ps !== null)
      return { kind: 'system', path, index, postscriptName: ps }
  }
  return null
}

function look(v: unknown): TextLook | null {
  const l = obj(v)
  const f = font(l?.font)
  const size = num(l?.size, 4, 400)
  const c = Array.isArray(l?.color) ? (l.color as unknown[]) : []
  const color =
    c.length === 3 && c.every((x) => num(x, 0, 1) !== null) ? (c as [number, number, number]) : null
  return f && size !== null && color ? { font: f, size, color } : null
}

function slots(v: unknown): Partial<Record<Slot, string>> | null {
  const s = obj(v)
  if (!s) return null
  const out: Partial<Record<Slot, string>> = {}
  for (const [k, t] of Object.entries(s)) {
    if (!SLOTS.includes(k as Slot)) return null
    const text = str(t, 500)
    if (text === null) return null
    if (text.trim()) out[k as Slot] = text
  }
  return Object.keys(out).length > 0 ? out : null
}

function permissions(v: unknown): Permissions | null {
  const p = obj(v)
  if (!p) return null
  const print = ['none', 'low', 'high'].includes(p.print as string) ? (p.print as PrintAllowed) : null
  const keys = ['copy', 'edit', 'comments', 'fillForms', 'assemble', 'accessibility'] as const
  if (print === null || keys.some((k) => typeof p[k] !== 'boolean')) return null
  return {
    print,
    copy: p.copy as boolean,
    edit: p.edit as boolean,
    comments: p.comments as boolean,
    fillForms: p.fillForms as boolean,
    assemble: p.assemble as boolean,
    accessibility: p.accessibility as boolean
  }
}

/** A step as PaperTidy can run it, or null when anything in it is off. */
export function sanitizeStep(v: unknown): ActionStep | null {
  const s = obj(v)
  if (!s) return null
  switch (s.kind) {
    case 'ocr': {
      const langs = Array.isArray(s.languages) ? s.languages : []
      const ok =
        langs.length > 0 &&
        langs.length <= 6 &&
        langs.every((l) => typeof l === 'string' && /^[a-z_]{2,20}$/.test(l))
      const flags = ['redo', 'deskew', 'autoRotate', 'contrast'].map((k) => bool(s[k]))
      if (!ok || flags.some((f) => f === null)) return null
      return {
        kind: 'ocr',
        languages: langs as string[],
        redo: s.redo as boolean,
        deskew: s.deskew as boolean,
        autoRotate: s.autoRotate as boolean,
        contrast: s.contrast as boolean
      }
    }
    case 'optimize': {
      const settings = sanitizeOptimizeSettings(s.settings)
      return settings ? { kind: 'optimize', settings } : null
    }
    case 'watermark': {
      const text = s.text === null ? null : str(s.text, 500)
      const image = s.image === null ? null : str(s.image, MAX_IMAGE_BASE64)
      const l = look(s.look)
      const imageScale = num(s.imageScale, 0.05, 1)
      const opacity = num(s.opacity, 0.05, 1)
      const rotation = num(s.rotation, -360, 360)
      const anchor = ANCHORS.includes(s.anchor as Anchor) ? (s.anchor as Anchor) : null
      const behind = bool(s.behind)
      const content =
        (text !== null && text.trim() !== '') !== (image !== null && /^[A-Za-z0-9+/=]+$/.test(image))
      if (
        !content ||
        !l ||
        imageScale === null ||
        opacity === null ||
        rotation === null ||
        !anchor ||
        behind === null
      )
        return null
      return {
        kind: 'watermark',
        text: image ? null : text,
        look: l,
        image,
        imageScale,
        opacity,
        rotation,
        anchor,
        behind
      }
    }
    case 'headerFooter':
    case 'bates': {
      const sl = slots(s.slots)
      const l = look(s.look)
      const margin = num(s.margin, 0, 200)
      let bates: BatesSpec | null = null
      if (s.kind === 'bates') {
        const b = obj(s.bates)
        const prefix = str(b?.prefix, 50)
        const suffix = str(b?.suffix, 50)
        const start = num(b?.start, 0, 1e12)
        const digits = num(b?.digits, 1, 12)
        if (prefix === null || suffix === null || start === null || digits === null) return null
        bates = { prefix, suffix, start: Math.round(start), digits: Math.round(digits) }
        if (!sl || !Object.values(sl).some((t) => t.includes('{bates}'))) return null
      }
      if (!sl || !l || margin === null) return null
      return { kind: s.kind, slots: sl, look: l, margin, bates }
    }
    case 'flatten': {
      const a = bool(s.annotations)
      const f = bool(s.forms)
      return a !== null && f !== null && (a || f) ? { kind: 'flatten', annotations: a, forms: f } : null
    }
    case 'sanitize': {
      const o = obj(s.options)
      const keys = ['metadata', 'hiddenText', 'attachments', 'scripts', 'comments', 'hiddenLayers'] as const
      if (!o || keys.some((k) => typeof o[k] !== 'boolean') || !keys.some((k) => o[k])) return null
      return {
        kind: 'sanitize',
        options: Object.fromEntries(keys.map((k) => [k, o[k]])) as unknown as SanitizeOptions
      }
    }
    case 'security': {
      const method = s.method === 'aes-128' ? 'aes-128' : s.method === 'aes-256' ? 'aes-256' : null
      const open = bool(s.openPassword)
      const perm = bool(s.permissionsPassword)
      const p = permissions(s.permissions)
      if (!method || open === null || perm === null || !p || (!open && !perm)) return null
      return { kind: 'security', method, openPassword: open, permissionsPassword: perm, permissions: p }
    }
    default:
      return null
  }
}

/** An Action as PaperTidy can run it, or null. */
export function sanitizeAction(v: unknown): Action | null {
  const a = obj(v)
  const id = str(a?.id, 100)
  const name = str(a?.name, 120)?.trim() ?? ''
  const raw = Array.isArray(a?.steps) ? (a.steps as unknown[]) : null
  if (!id || !/^[\w-]+$/.test(id) || !name || !raw || raw.length === 0 || raw.length > MAX_STEPS) return null
  const steps = raw.map(sanitizeStep)
  if (steps.some((s) => s === null)) return null
  return { id, name, steps: steps as ActionStep[] }
}

/** A short description of a step, for lists and logs. */
export function stepLabel(s: ActionStep): string {
  switch (s.kind) {
    case 'ocr':
      return `Recognize text (${s.languages.join(', ')}${s.redo ? ', redo' : ''})`
    case 'optimize':
      return `Optimize file size (${s.settings.preset}${s.settings.grayscale ? ', grayscale' : ''})`
    case 'watermark':
      return s.text ? `Watermark “${s.text}”` : 'Watermark (picture)'
    case 'headerFooter':
      return `Header & footer: ${Object.values(s.slots).join(' · ')}`
    case 'bates':
      return `Bates numbering from ${s.bates?.prefix ?? ''}${String(s.bates?.start ?? 1).padStart(s.bates?.digits ?? 1, '0')}`
    case 'flatten':
      return `Flatten ${s.annotations && s.forms ? 'comments and form fields' : s.annotations ? 'comments' : 'form fields'}`
    case 'sanitize':
      return 'Remove hidden information'
    case 'security':
      return `Security (${s.method.toUpperCase()}${s.openPassword ? ', open password' : ''}${s.permissionsPassword ? ', permissions password' : ''})`
  }
}

/** Which passwords running the Action asks for. */
export function passwordsNeeded(a: Pick<Action, 'steps'>): { open: boolean; permissions: boolean } {
  const sec = a.steps.filter((s) => s.kind === 'security')
  return { open: sec.some((s) => s.openPassword), permissions: sec.some((s) => s.permissionsPassword) }
}

// --- output names ------------------------------------------------------------

export const DEFAULT_PATTERN = '{name}-{action}'

/** A file name that's safe on every OS (no folders, no reserved characters, not a device name). */
export function safeName(name: string): string {
  let s = name
    // eslint-disable-next-line no-control-regex -- control characters are what's removed
    .replace(/[<>:"/\\|?*\u0000-\u001f\u007f]/g, '_')
    .replace(/[. ]+$/, '')
    .trim()
  if (/^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i.test(s)) s = `_${s}`
  return Array.from(s).slice(0, 180).join('') || 'document'
}

/**
 * The output file name for an input: the pattern's {name} (the input's name
 * without .pdf), {n} (1-based position), {date} (YYYY-MM-DD) and {action},
 * made safe, with ".pdf".
 */
export function outputName(
  pattern: string,
  t: { readonly name: string; readonly n: number; readonly date: string; readonly action: string }
): string {
  const base = t.name.replace(/\.pdf$/i, '')
  const filled = (pattern.trim() || DEFAULT_PATTERN)
    .replace(/\{name\}/g, base)
    .replace(/\{n\}/g, String(t.n))
    .replace(/\{date\}/g, t.date)
    .replace(/\{action\}/g, t.action)
  return `${safeName(filled.replace(/\.pdf$/i, ''))}.pdf`
}

// --- Action files (export from the app, run from the CLI) -------------------

export const ACTION_FILE_EXTENSION = '.papertidy-action.json'

export function actionFileText(a: Action): string {
  return `${JSON.stringify({ format: 'papertidy-action', version: 1, action: a }, null, 2)}\n`
}

/** An Action from a file's text (PaperTidy's export, or a bare Action), or null. */
export function readActionFile(text: string): Action | null {
  let v: unknown
  try {
    v = JSON.parse(text)
  } catch {
    return null
  }
  const o = obj(v)
  // 'folio-action': exported before the app was renamed (D-049).
  return sanitizeAction(o?.format === 'papertidy-action' || o?.format === 'folio-action' ? o.action : v)
}
