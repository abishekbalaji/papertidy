import { mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { describe, expect, it } from 'vitest'
import { insideFolder } from '../../../src/main/files/folder-check'
import {
  convertOffice,
  findSoffice,
  OfficeError,
  sofficeArgs,
  standardLocations,
  workFolder
} from '../../../src/main/services/office'
import { sanitizeHtmlPdfOptions, webAddress } from '../../../src/shared/convert/convert'

const FAKE = join(__dirname, '../../fixtures/fake-soffice.cjs')
const temp = (): string => mkdtempSync(join(tmpdir(), 'papertidy-office-'))

describe('LibreOffice (M14)', () => {
  it('standard install folders per platform', () => {
    expect(
      standardLocations('win32', {
        ProgramFiles: 'C:\\Program Files',
        'ProgramFiles(x86)': 'C:\\Program Files (x86)'
      })
    ).toEqual([
      join('C:\\Program Files', 'LibreOffice', 'program', 'soffice.exe'),
      join('C:\\Program Files (x86)', 'LibreOffice', 'program', 'soffice.exe')
    ])
    expect(standardLocations('darwin', {})).toEqual(['/Applications/LibreOffice.app/Contents/MacOS/soffice'])
    expect(standardLocations('linux', {})).toContain('/usr/bin/soffice')
  })

  it('finds soffice on PATH, or the override; nothing when it isn’t there', async () => {
    const dir = temp()
    const exe = join(dir, process.platform === 'win32' ? 'soffice.exe' : 'soffice')
    writeFileSync(exe, '', { mode: 0o755 })
    expect(await findSoffice({ PATH: dir, PAPERTIDY_SOFFICE: '' }, process.platform)).toBe(exe)
    expect(await findSoffice({ PAPERTIDY_SOFFICE: FAKE }, process.platform)).toBe(FAKE)
    expect(await findSoffice({ PAPERTIDY_SOFFICE: join(dir, 'missing') }, process.platform)).toBeNull()
    expect(await findSoffice({ PATH: temp() }, 'linux')).toBeNull()
  })

  it('the command line: headless, its own profile, into a folder', () => {
    const args = sofficeArgs('/in/report.docx', '/out', '/tmp/profile')
    expect(args[0]).toBe(`-env:UserInstallation=${pathToFileURL('/tmp/profile').href}`)
    expect(args).toEqual(
      expect.arrayContaining(['--headless', '--norestore', '--convert-to', 'pdf', '--outdir', '/out'])
    )
    expect(args[args.length - 1]).toBe('/in/report.docx')
  })

  it.skipIf(process.platform === 'win32')(
    'the work folder is readable only by this user (it holds a copy of the document)',
    async () => {
      const dir = await workFolder()
      try {
        expect(statSync(dir).mode & 0o777).toBe(0o700)
      } finally {
        rmSync(dir, { recursive: true, force: true })
      }
    }
  )

  it('converts with the stand-in; a failure and Cancel are reported', async () => {
    const dir = temp()
    for (const n of ['report.docx', 'fail.docx', 'slow.docx']) writeFileSync(join(dir, n), 'x')
    const pdf = await convertOffice(FAKE, join(dir, 'report.docx'), new AbortController().signal)
    expect(new TextDecoder().decode(pdf.subarray(0, 8))).toBe('%PDF-1.7')
    expect(new TextDecoder('latin1').decode(pdf)).toContain('Converted report.docx')
    await expect(convertOffice(FAKE, join(dir, 'fail.docx'), new AbortController().signal)).rejects.toThrow(
      'exit code 2'
    )
    const c = new AbortController()
    const slow = convertOffice(FAKE, join(dir, 'slow.docx'), c.signal)
    setTimeout(() => {
      c.abort()
    }, 300)
    await expect(slow).rejects.toMatchObject({ cancelled: true })
    await expect(slow).rejects.toBeInstanceOf(OfficeError)
  }, 30_000)
})

describe('HTML to PDF checks (M14)', () => {
  it('web addresses: http(s) only, scheme added when missing', () => {
    expect(webAddress('example.com/a')).toBe('https://example.com/a')
    expect(webAddress('http://localhost:8080/')).toBe('http://localhost:8080/')
    expect(webAddress('file:///etc/passwd')).toBeNull()
    expect(webAddress('javascript:alert(1)')).toBeNull()
    expect(webAddress('  ')).toBeNull()
  })

  it('options: known values only', () => {
    expect(
      sanitizeHtmlPdfOptions({ pageSize: 'Letter', landscape: true, margins: 'none', background: false })
    ).toEqual({
      pageSize: 'Letter',
      landscape: true,
      margins: 'none',
      background: false
    })
    expect(sanitizeHtmlPdfOptions({ pageSize: 'A0', landscape: 'yes' })).toEqual({
      pageSize: 'A4',
      landscape: false,
      margins: 'default',
      background: true
    })
  })

  it('a local page may load files from its own folder only', () => {
    const dir = temp()
    expect(insideFolder(pathToFileURL(join(dir, 'img', 'a.png')).href, dir)).toBe(true)
    expect(insideFolder(pathToFileURL(join(dir, '..', 'secret.txt')).href, dir)).toBe(false)
    expect(insideFolder(pathToFileURL(`${dir}-other/a.png`).href, dir)).toBe(false)
    expect(insideFolder('https://example.com/a.png', dir)).toBe(false)
  })
})
