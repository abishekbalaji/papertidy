import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, extname, join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { mergeDocuments, extractDocument, planParts, safeFileLabel } from '@engine/pages/assemble'
import { runSteps, type StepContext } from '@engine/batch/pipeline'
import { saveOutput } from '@engine/core/output'
import { openSource } from '@engine/core/source'
import {
  newStep,
  readActionFile,
  safeName,
  stepLabel,
  type Action,
  type ActionStep,
  type WatermarkStep
} from '@shared/automation/actions'
import { ANCHORS, type Anchor } from '@shared/document/decorations'
import type { FontRef } from '@shared/text/fonts'
import { batchLog, overwritesInput, runBatch, today, type BatchInput } from '@shared/automation/batch'
import { PRESETS, type PresetName } from '@shared/convert/optimize'
import { parseRangeGroups } from '@shared/pages/page-ranges'
import { sanitizeAction } from '@shared/automation/actions'
import type { SplitPlan } from '@shared/engine-types'
import { ALL_PERMISSIONS, type Permissions } from '@shared/document/security'
import { nodeRecognizer } from './recognizer'
import { asset, cliMupdf } from './runtime'

/**
 * `papertidy <command>` (M18, D-041): the engine in plain Node. Exit codes:
 * 0 everything worked, 1 some file failed (the others still finished),
 * 2 the command line was wrong. Inputs are never written.
 */

export interface Io {
  out(text: string): void
  err(text: string): void
}

class UsageError extends Error {}

const HELP = `PaperTidy command line

Usage: papertidy <command> [options]

Commands:
  merge <a.pdf> <b.pdf>… -o <out.pdf>          One PDF of the files, in order
  split <in.pdf> -o <folder> (--every N | --ranges "1-3,4-6" | --bookmarks)
  compress <in…> -o <out>  [--preset lossless|high|balanced|smallest] [--grayscale]
  ocr <in…> -o <out>       [--lang eng+deu] [--redo] [--no-deskew] [--no-rotate] [--contrast]
  encrypt <in…> -o <out>   [--open-password P] [--owner-password P] [--aes128]
                           [--print none|low|high] [--no-copy] [--no-edit] [--no-comments]
                           [--no-forms] [--no-assemble]
  watermark <in…> -o <out> (--text T | --image file.png) [--size 72] [--opacity 0.3]
                           [--angle 45] [--color #cc0000] [--position center] [--behind]
  run-action <action> <in…> -o <folder> [--pattern "{name}-{action}"]
                           [--open-password P] [--permissions-password P]
      <action> is a .papertidy-action.json file, or the name of an Action saved in PaperTidy.

Inputs are PDF files or folders (their PDFs; --recursive for subfolders).
With one input and an -o ending in .pdf, that's the output file; otherwise -o
is a folder, and files are named by --pattern ({name}, {n}, {date}, {action}).
Common options: --password P (for protected inputs), --overwrite, --quiet.
Exit codes: 0 done, 1 some files failed (the rest finished), 2 usage error.
`

const COMMON = {
  output: { type: 'string', short: 'o' },
  password: { type: 'string' },
  overwrite: { type: 'boolean' },
  recursive: { type: 'boolean' },
  quiet: { type: 'boolean', short: 'q' },
  pattern: { type: 'string' },
  help: { type: 'boolean', short: 'h' }
} as const

/** PDF inputs: files as given, folders' PDFs (sorted), recursively if asked. */
function inputsOf(paths: readonly string[], recursive: boolean): string[] {
  const out: string[] = []
  const walk = (dir: string): void => {
    for (const e of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const p = join(dir, e.name)
      if (e.isDirectory() && recursive) walk(p)
      else if (e.isFile() && extname(e.name).toLowerCase() === '.pdf') out.push(p)
    }
  }
  for (const p of paths) {
    const full = resolve(p)
    if (!existsSync(full)) throw new UsageError(`No such file or folder: ${p}`)
    if (statSync(full).isDirectory()) walk(full)
    else out.push(full)
  }
  if (out.length === 0) throw new UsageError('No PDF files to work on.')
  return out
}

/** The CLI's fonts: the standard 14 (not embedded), and the bundled Noto Sans regular and bold. */
function fontBytes(ref: FontRef): Promise<Uint8Array | undefined> {
  if (ref.kind === 'standard') return Promise.resolve(undefined)
  const files: Record<string, [string, string]> = {
    'noto-sans': ['NotoSans-Regular.ttf', '@expo-google-fonts/noto-sans/400Regular/NotoSans_400Regular.ttf'],
    'noto-sans-bold': ['NotoSans-Bold.ttf', '@expo-google-fonts/noto-sans/700Bold/NotoSans_700Bold.ttf']
  }
  const f = ref.kind === 'bundled' ? files[ref.id] : undefined
  if (!f)
    return Promise.reject(
      new Error('This font isn’t available on the command line (use Helvetica or Noto Sans).')
    )
  return Promise.resolve(new Uint8Array(readFileSync(asset(join('fonts', f[0]), join('node_modules', f[1])))))
}

/** Where PaperTidy keeps its saved Actions (the app's user data folder). */
function savedActionsFile(): string | null {
  const env = process.env.PAPERTIDY_ACTIONS
  if (env) return env
  const base =
    process.platform === 'win32'
      ? (process.env.APPDATA ?? join(homedir(), 'AppData', 'Roaming'))
      : process.platform === 'darwin'
        ? join(homedir(), 'Library', 'Application Support')
        : (process.env.XDG_CONFIG_HOME ?? join(homedir(), '.config'))
  for (const name of ['PaperTidy', 'papertidy']) {
    const p = join(base, name, 'actions.json')
    if (existsSync(p)) return p
  }
  return null
}

function loadAction(spec: string): Action {
  if (existsSync(spec) && statSync(spec).isFile()) {
    const a = readActionFile(readFileSync(spec, 'utf8'))
    if (!a) throw new UsageError(`${spec} isn’t a PaperTidy Action file.`)
    return a
  }
  const file = savedActionsFile()
  if (!file) throw new UsageError(`No Action file “${spec}”, and PaperTidy has no saved Actions here.`)
  let list: unknown
  try {
    list = JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    throw new UsageError(`PaperTidy’s saved Actions (${file}) can’t be read.`)
  }
  const raw = Array.isArray(list) ? list : ((list as { actions?: unknown[] } | null)?.actions ?? [])
  const found = raw.map(sanitizeAction).find((a) => a?.name.toLowerCase() === spec.toLowerCase())
  if (!found) throw new UsageError(`No saved Action named “${spec}”.`)
  return found
}

/** Runs steps on every input, to one file (one input, -o x.pdf) or into a folder. */
async function runOn(
  io: Io,
  inputs: readonly string[],
  steps: readonly ActionStep[],
  action: string,
  o: { output: string; password?: string | undefined; overwrite: boolean; quiet: boolean; pattern: string },
  passwords: StepContext['passwords'] = {}
): Promise<number> {
  await cliMupdf()
  const single = inputs.length === 1 && o.output.toLowerCase().endsWith('.pdf')
  const dir = single ? null : resolve(o.output)
  if (dir) mkdirSync(dir, { recursive: true })
  const insensitive = process.platform !== 'linux'
  const ctx: StepContext = {
    fileName: '',
    date: today(),
    passwords,
    bates: null,
    fontBytes,
    recognizer: (langs, pages) => nodeRecognizer(langs, pages),
    progress: (t) => {
      if (!o.quiet) io.err(`  ${t}\n`)
    },
    cancelled: () => false
  }
  const batch: BatchInput[] = inputs.map((p) => ({
    name: basename(p),
    where: p,
    read: () => Promise.resolve(new Uint8Array(readFileSync(p)))
  }))
  const started = new Date()
  const outcomes = await runBatch(
    batch,
    {
      process: (bytes, input) => runSteps(bytes, o.password, steps, { ...ctx, fileName: input.name }),
      write: (name, bytes) => {
        const target = single ? resolve(o.output) : join(dir ?? '.', name)
        if (overwritesInput(target, inputs, insensitive))
          throw new Error('The output would replace an input file: refused.')
        if (existsSync(target) && !o.overwrite)
          throw new Error(`${target} exists (add --overwrite to replace it).`)
        writeFileSync(target, bytes)
        return Promise.resolve(target)
      },
      onStart: (i) => {
        if (!o.quiet) io.err(`[${i + 1}/${inputs.length}] ${inputs[i] ?? ''}\n`)
      },
      onDone: (_i, r) => {
        if (r.ok) {
          if (!o.quiet) io.out(`OK      ${r.where} → ${r.output ?? ''}\n`)
          for (const n of r.notes) if (!o.quiet) io.out(`        ${n}\n`)
        } else io.err(`FAILED  ${r.where}: ${r.error ?? ''}\n`)
      }
    },
    { pattern: o.pattern, action, date: today() }
  )
  const failed = outcomes.filter((r) => !r.ok).length
  if (dir && inputs.length > 1)
    writeFileSync(
      join(dir, 'papertidy-batch-log.txt'),
      batchLog(outcomes, { action, steps: steps.map(stepLabel), started, total: inputs.length })
    )
  if (!o.quiet || failed > 0) io.out(`${outcomes.length - failed} done, ${failed} failed.\n`)
  return failed > 0 ? 1 : 0
}

function required(v: string | undefined, what: string): string {
  if (!v) throw new UsageError(`${what} is required.`)
  return v
}

function number(v: string | undefined, what: string, lo: number, hi: number, def: number): number {
  if (v === undefined) return def
  const n = Number(v)
  if (!Number.isFinite(n) || n < lo || n > hi)
    throw new UsageError(`${what} must be between ${lo} and ${hi}.`)
  return n
}

function colour(v: string | undefined): [number, number, number] | null {
  if (v === undefined) return null
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(v)
  if (!m) throw new UsageError('--color must look like #cc0000.')
  return [1, 2, 3].map((i) => parseInt(m[i] ?? '0', 16) / 255) as [number, number, number]
}

async function merge(io: Io, args: string[]): Promise<number> {
  const { values, positionals } = parseArgs({ args, options: COMMON, allowPositionals: true })
  const output = resolve(required(values.output, '-o <out.pdf>'))
  const files = inputsOf(positionals, values.recursive ?? false)
  if (files.length < 2) throw new UsageError('merge needs at least two PDFs.')
  if (overwritesInput(output, files, process.platform !== 'linux'))
    throw new UsageError('The output would replace an input file.')
  if (existsSync(output) && !values.overwrite)
    throw new UsageError(`${output} exists (add --overwrite to replace it).`)
  await cliMupdf()
  const sources = files.map((f) => {
    const bytes = new Uint8Array(readFileSync(f))
    const probe = openSource(bytes, values.password)
    if (!probe.ok)
      return {
        name: basename(f),
        bytes,
        pages: [0],
        ...(values.password ? { password: values.password } : {})
      }
    const n = probe.doc.countPages()
    probe.doc.destroy()
    return {
      name: basename(f),
      bytes,
      pages: Array.from({ length: n }, (_, i) => i),
      ...(values.password ? { password: values.password } : {})
    }
  })
  const r = mergeDocuments(sources, () => undefined)
  if (!r.ok) {
    io.err(
      `FAILED  ${r.source}: ${r.code === 'PASSWORD_REQUIRED' ? 'needs a password (--password)' : 'can’t be read'}\n`
    )
    return 1
  }
  try {
    writeFileSync(output, saveOutput(r.doc))
  } finally {
    r.doc.destroy()
  }
  if (!values.quiet) io.out(`OK      ${files.length} files → ${output}\n`)
  return 0
}

async function split(io: Io, args: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args,
    options: {
      ...COMMON,
      every: { type: 'string' },
      ranges: { type: 'string' },
      bookmarks: { type: 'boolean' }
    },
    allowPositionals: true
  })
  const [file, ...rest] = positionals
  if (!file || rest.length > 0) throw new UsageError('split takes one PDF.')
  const dir = resolve(required(values.output, '-o <folder>'))
  const ways = [values.every !== undefined, values.ranges !== undefined, values.bookmarks === true].filter(
    Boolean
  ).length
  if (ways !== 1) throw new UsageError('Choose one of --every N, --ranges "…" or --bookmarks.')
  await cliMupdf()
  const src = openSource(new Uint8Array(readFileSync(file)), values.password)
  if (!src.ok) {
    io.err(
      `FAILED  ${file}: ${src.code === 'PASSWORD_REQUIRED' ? 'needs a password (--password)' : 'can’t be read'}\n`
    )
    return 1
  }
  try {
    const n = src.doc.countPages()
    let plan: SplitPlan
    if (values.every !== undefined)
      plan = { mode: 'every', pages: Math.round(number(values.every, '--every', 1, n, 1)) }
    else if (values.ranges !== undefined) {
      const g = parseRangeGroups(values.ranges, n)
      if (!g.ok) throw new UsageError(g.message)
      plan = { mode: 'ranges', groups: g.value }
    } else plan = { mode: 'bookmarks' }
    const parts = planParts(src.doc, plan)
    if (parts.length === 0) throw new UsageError('That makes no parts (no bookmarks?).')
    mkdirSync(dir, { recursive: true })
    const base = basename(file).replace(/\.pdf$/i, '')
    for (const part of parts) {
      const target = join(dir, `${safeName(`${base}-${safeFileLabel(part.label)}`)}.pdf`)
      if (existsSync(target) && !values.overwrite)
        throw new UsageError(`${target} exists (add --overwrite to replace it).`)
      const doc = extractDocument(src.doc, part.pages)
      try {
        writeFileSync(target, saveOutput(doc))
      } finally {
        doc.destroy()
      }
      if (!values.quiet) io.out(`OK      pages ${part.pages.length} → ${target}\n`)
    }
  } finally {
    src.doc.destroy()
  }
  return 0
}

const COMMANDS = ['merge', 'split', 'compress', 'ocr', 'encrypt', 'watermark', 'run-action'] as const

async function command(io: Io, name: string, args: string[]): Promise<number> {
  if (name === 'merge') return merge(io, args)
  if (name === 'split') return split(io, args)
  const extra = {
    compress: { preset: { type: 'string' }, grayscale: { type: 'boolean' } },
    ocr: {
      lang: { type: 'string' },
      redo: { type: 'boolean' },
      'no-deskew': { type: 'boolean' },
      'no-rotate': { type: 'boolean' },
      contrast: { type: 'boolean' }
    },
    encrypt: {
      'open-password': { type: 'string' },
      'owner-password': { type: 'string' },
      aes128: { type: 'boolean' },
      print: { type: 'string' },
      'no-copy': { type: 'boolean' },
      'no-edit': { type: 'boolean' },
      'no-comments': { type: 'boolean' },
      'no-forms': { type: 'boolean' },
      'no-assemble': { type: 'boolean' }
    },
    watermark: {
      text: { type: 'string' },
      image: { type: 'string' },
      size: { type: 'string' },
      opacity: { type: 'string' },
      angle: { type: 'string' },
      color: { type: 'string' },
      position: { type: 'string' },
      behind: { type: 'boolean' },
      scale: { type: 'string' }
    },
    'run-action': { 'open-password': { type: 'string' }, 'permissions-password': { type: 'string' } }
  } as const
  if (!(name in extra)) throw new UsageError(`Unknown command “${name}”. Commands: ${COMMANDS.join(', ')}.`)
  const { values: v, positionals } = parseArgs({
    args,
    options: { ...COMMON, ...extra[name as keyof typeof extra] },
    allowPositionals: true
  })
  const values = v as Record<string, string | boolean | undefined>
  const str = (k: string): string | undefined => (typeof values[k] === 'string' ? values[k] : undefined)
  const flag = (k: string): boolean => values[k] === true
  const output = required(str('output'), '-o <output>')
  let inputs: string[]
  let steps: ActionStep[]
  let action = name
  let passwords: StepContext['passwords'] = {}
  if (name === 'run-action') {
    const [spec, ...files] = positionals
    if (!spec) throw new UsageError('run-action needs an Action (a file or a saved name).')
    const a = loadAction(spec)
    inputs = inputsOf(files, flag('recursive'))
    steps = [...a.steps]
    action = a.name
    passwords = { open: str('open-password'), permissions: str('permissions-password') }
  } else {
    inputs = inputsOf(positionals, flag('recursive'))
    if (name === 'compress') {
      const preset = (str('preset') ?? 'balanced') as PresetName
      if (!(preset in PRESETS)) throw new UsageError('--preset is lossless, high, balanced or smallest.')
      steps = [
        {
          kind: 'optimize',
          settings: {
            preset,
            custom: { downsampleAbove: 225, targetDpi: 150, jpegQuality: 75 },
            grayscale: flag('grayscale')
          }
        }
      ]
    } else if (name === 'ocr') {
      steps = [
        {
          kind: 'ocr',
          languages: (str('lang') ?? 'eng')
            .split('+')
            .map((l) => l.trim())
            .filter(Boolean),
          redo: flag('redo'),
          deskew: !flag('no-deskew'),
          autoRotate: !flag('no-rotate'),
          contrast: flag('contrast')
        }
      ]
    } else if (name === 'encrypt') {
      const open = str('open-password')
      const owner = str('owner-password')
      if (!open && !owner) throw new UsageError('encrypt needs --open-password and/or --owner-password.')
      const print = str('print') ?? 'high'
      if (!['none', 'low', 'high'].includes(print)) throw new UsageError('--print is none, low or high.')
      const permissions: Permissions = {
        ...ALL_PERMISSIONS,
        print: print as Permissions['print'],
        copy: !flag('no-copy'),
        edit: !flag('no-edit'),
        comments: !flag('no-comments'),
        fillForms: !flag('no-forms'),
        assemble: !flag('no-assemble')
      }
      steps = [
        {
          kind: 'security',
          method: flag('aes128') ? 'aes-128' : 'aes-256',
          openPassword: !!open,
          permissionsPassword: !!owner,
          permissions
        }
      ]
      passwords = { open, permissions: owner }
    } else {
      const base = newStep('watermark') as WatermarkStep
      const text = str('text')
      const image = str('image')
      if (!!text === !!image) throw new UsageError('watermark needs --text or --image (one of them).')
      const position = (str('position') ?? 'center') as Anchor
      if (!ANCHORS.includes(position)) throw new UsageError(`--position is one of ${ANCHORS.join(', ')}.`)
      steps = [
        {
          ...base,
          text: text ?? null,
          image: image ? readFileSync(image).toString('base64') : null,
          imageScale: number(str('scale'), '--scale', 0.05, 1, base.imageScale),
          look: {
            ...base.look,
            size: number(str('size'), '--size', 4, 400, base.look.size),
            color: colour(str('color')) ?? base.look.color
          },
          opacity: number(str('opacity'), '--opacity', 0.05, 1, base.opacity),
          rotation: number(str('angle'), '--angle', -360, 360, base.rotation),
          anchor: position,
          behind: flag('behind')
        }
      ]
    }
  }
  return runOn(
    io,
    inputs,
    steps,
    action,
    {
      output,
      ...(str('password') ? { password: str('password') } : {}),
      overwrite: flag('overwrite'),
      quiet: flag('quiet'),
      pattern: str('pattern') ?? (name === 'run-action' ? '{name}-{action}' : '{name}')
    },
    passwords
  )
}

/** Runs a command line; returns the exit code. */
export async function runCli(argv: readonly string[], io: Io): Promise<number> {
  const [name, ...args] = argv
  if (!name || name === '--help' || name === '-h' || name === 'help') {
    io.out(HELP)
    return name ? 0 : 2
  }
  if (args.includes('--help') || args.includes('-h')) {
    io.out(HELP)
    return 0
  }
  try {
    return await command(io, name, args)
  } catch (err) {
    if (
      err instanceof UsageError ||
      (err instanceof Error &&
        'code' in err &&
        String((err as { code: unknown }).code).startsWith('ERR_PARSE_ARGS'))
    ) {
      io.err(`papertidy: ${err.message}\nRun "papertidy --help" for usage.\n`)
      return 2
    }
    io.err(`papertidy: ${err instanceof Error ? err.message : String(err)}\n`)
    return 1
  }
}
