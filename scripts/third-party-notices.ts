import { execSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * PaperTidy's licence files for the packages (M20, D-043): out/licenses/LICENSE
 * (PaperTidy's own, AGPL-3.0-or-later, as MuPDF requires) and
 * THIRD-PARTY-NOTICES.txt, every production dependency (transitive too,
 * from `pnpm licenses list --prod`) with its licence and licence text.
 * electron-builder copies them into resources/licenses/; Electron's and
 * Chromium's own (LICENSE.electron.txt, LICENSES.chromium.html) come with
 * Electron.
 */

/** One entry of `pnpm licenses list --json`. */
export interface LicensedPackage {
  readonly name: string
  readonly versions: readonly string[]
  readonly paths: readonly string[]
  readonly license: string
  readonly homepage?: string
}

const LICENSE_FILE = /^(licen[cs]e|copying|notice)(\.[a-z]+)?$/i
/** Longest licence text kept per package. */
const MAX_TEXT = 40_000

/** The licence text in a package's folder, or ''. */
export function licenseText(dir: string): string {
  let names: string[]
  try {
    names = readdirSync(dir)
  } catch {
    return ''
  }
  const file = names.filter((n) => LICENSE_FILE.test(n)).sort()[0]
  if (!file) return ''
  const text = readFileSync(join(dir, file), 'utf8').replace(/\r\n?/g, '\n').trim()
  return text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT)}\n[…]` : text
}

const NOTES = [
  'PaperTidy is free software under the GNU Affero General Public License, version 3 or later',
  '(LICENSE, beside this file), as MuPDF (AGPL-3.0-or-later) requires. Its source is the',
  'repository the package was built from.',
  '',
  'Also bundled, with their packages below:',
  '- the Noto Sans, Noto Serif and Noto Sans Mono fonts and the signature script fonts',
  '  (Caveat, Dancing Script, Great Vibes): SIL Open Font License 1.1;',
  '- the Tesseract language models (tessdata best_int, via @tesseract.js-data): Apache-2.0.',
  "Electron's and Chromium's licences are in LICENSE.electron.txt and LICENSES.chromium.html",
  'in the application folder.'
]

/** THIRD-PARTY-NOTICES.txt from the licence list and a reader for each package's folder. */
export function noticesText(
  groups: Readonly<Record<string, readonly LicensedPackage[]>>,
  readText: (dir: string) => string = licenseText
): string {
  const packages = Object.values(groups)
    .flat()
    .sort((a, b) => a.name.localeCompare(b.name))
  const rule = '='.repeat(78)
  const parts = [`PaperTidy: third-party notices\n${rule}\n\n${NOTES.join('\n')}\n`]
  for (const p of packages) {
    const text = p.paths.map(readText).find((t) => t !== '') ?? ''
    parts.push(
      [
        rule,
        `${p.name} ${p.versions.join(', ')}`,
        `License: ${p.license}`,
        ...(p.homepage ? [`Home: ${p.homepage}`] : []),
        '',
        text || `(No licence file in the package; its licence is ${p.license}.)`,
        ''
      ].join('\n')
    )
  }
  return `${parts.join('\n')}\n`
}

function main(): void {
  const root = join(__dirname, '..')
  const json = execSync('pnpm licenses list --prod --json', {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024
  })
  const groups = JSON.parse(json) as Record<string, LicensedPackage[]>
  const out = join(root, 'out', 'licenses')
  mkdirSync(out, { recursive: true })
  writeFileSync(join(out, 'THIRD-PARTY-NOTICES.txt'), noticesText(groups))
  const own = join(root, 'LICENSE')
  if (!existsSync(own)) throw new Error('LICENSE is missing')
  copyFileSync(own, join(out, 'LICENSE'))
  const count = Object.values(groups).reduce((n, l) => n + l.length, 0)
  process.stdout.write(`Licences of ${count} packages written to out/licenses/\n`)
}

if (process.argv[1]?.endsWith('third-party-notices.ts')) {
  try {
    main()
  } catch (err) {
    process.stderr.write(`${err instanceof Error ? (err.stack ?? err.message) : String(err)}\n`)
    process.exit(1)
  }
}
