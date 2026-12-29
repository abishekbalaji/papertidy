import { spawn } from 'node:child_process'
import { constants, promises as fsp } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, delimiter, extname, join } from 'node:path'
import { pathToFileURL } from 'node:url'

/**
 * Office files to PDF (M14, D-037) through LibreOffice, only when it is
 * installed (`soffice`); PaperTidy never downloads it. The conversion runs
 * headless with its own throwaway profile (so a LibreOffice already open
 * doesn't take the request), into a temporary folder, with a timeout and
 * Cancel. PAPERTIDY_SOFFICE names the program to use instead of searching (a
 * .js/.cjs file runs with Electron's Node: the tests' stand-in).
 */

export const OFFICE_EXTENSIONS = [
  'doc',
  'docx',
  'odt',
  'rtf',
  'xls',
  'xlsx',
  'ods',
  'csv',
  'ppt',
  'pptx',
  'odp',
  'odg'
] as const

const TIMEOUT_MS = 180_000

/** Where LibreOffice is installed by default on this platform. */
export function standardLocations(platform: NodeJS.Platform, env: NodeJS.ProcessEnv): string[] {
  if (platform === 'win32') {
    const roots = [env['ProgramFiles'], env['ProgramFiles(x86)'], env['ProgramW6432']].filter(
      (r): r is string => typeof r === 'string' && r !== ''
    )
    return [...new Set(roots)].map((r) => join(r, 'LibreOffice', 'program', 'soffice.exe'))
  }
  if (platform === 'darwin') return ['/Applications/LibreOffice.app/Contents/MacOS/soffice']
  return [
    '/usr/bin/soffice',
    '/usr/bin/libreoffice',
    '/usr/lib/libreoffice/program/soffice',
    '/opt/libreoffice/program/soffice',
    '/snap/bin/libreoffice'
  ]
}

async function executable(p: string): Promise<boolean> {
  try {
    const st = await fsp.stat(p)
    if (!st.isFile()) return false
    await fsp.access(p, process.platform === 'win32' ? constants.F_OK : constants.X_OK)
    return true
  } catch {
    return false
  }
}

/** The soffice program to run, or null when LibreOffice isn't found. */
export async function findSoffice(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform
): Promise<string | null> {
  const override = env['PAPERTIDY_SOFFICE']
  if (override) return (await executable(override)) ? override : null
  const names = platform === 'win32' ? ['soffice.exe', 'soffice.com'] : ['soffice', 'libreoffice']
  for (const dir of (env['PATH'] ?? env['Path'] ?? '').split(delimiter).filter(Boolean))
    for (const n of names) if (await executable(join(dir, n))) return join(dir, n)
  for (const p of standardLocations(platform, env)) if (await executable(p)) return p
  return null
}

/** soffice's command line for converting `input` into `outDir`, with its own profile. */
export function sofficeArgs(input: string, outDir: string, profileDir: string): string[] {
  return [
    `-env:UserInstallation=${pathToFileURL(profileDir).href}`,
    '--headless',
    '--norestore',
    '--nolockcheck',
    '--nodefault',
    '--convert-to',
    'pdf',
    '--outdir',
    outDir,
    input
  ]
}

export class OfficeError extends Error {
  constructor(
    message: string,
    readonly cancelled = false
  ) {
    super(message)
  }
}

/**
 * A fresh folder for one conversion, readable only by this user (mkdtemp:
 * 0700), since it holds a copy of the document (security check, 2026-11).
 */
export function workFolder(): Promise<string> {
  return fsp.mkdtemp(join(tmpdir(), 'papertidy-office-'))
}

/** Converts `input` to PDF with `soffice`; the PDF's bytes. Cancel kills the process. */
export async function convertOffice(
  soffice: string,
  input: string,
  signal: AbortSignal
): Promise<Uint8Array> {
  const work = await workFolder()
  const outDir = join(work, 'out')
  const profile = join(work, 'profile')
  await fsp.mkdir(outDir, { recursive: true })
  try {
    const args = sofficeArgs(input, outDir, profile)
    const script = /\.(c|m)?js$/i.test(soffice)
    const child = spawn(script ? process.execPath : soffice, script ? [soffice, ...args] : args, {
      stdio: 'ignore',
      windowsHide: true,
      env: script ? { ...process.env, ELECTRON_RUN_AS_NODE: '1' } : process.env
    })
    await new Promise<void>((resolve, reject) => {
      const kill = (): void => {
        child.kill()
      }
      const timer = setTimeout(() => {
        kill()
        reject(new OfficeError('LibreOffice took too long to convert the file.'))
      }, TIMEOUT_MS)
      signal.addEventListener('abort', () => {
        kill()
        reject(new OfficeError('Cancelled.', true))
      })
      child.on('error', () => {
        clearTimeout(timer)
        reject(new OfficeError('LibreOffice couldn’t be started.'))
      })
      child.on('exit', (code) => {
        clearTimeout(timer)
        if (signal.aborted) return
        if (code === 0) resolve()
        else reject(new OfficeError(`LibreOffice couldn’t convert the file (exit code ${code ?? 'none'}).`))
      })
    })
    const pdf = join(outDir, `${basename(input, extname(input))}.pdf`)
    try {
      return new Uint8Array(await fsp.readFile(pdf))
    } catch {
      throw new OfficeError('LibreOffice didn’t produce a PDF for that file.')
    }
  } finally {
    await fsp.rm(work, { recursive: true, force: true }).catch(() => undefined)
  }
}
