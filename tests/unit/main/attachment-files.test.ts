import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { basename, dirname } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { attachmentTemp, safeFileName } from '../../../src/main/files/attachment-files'

// Attachments opened with their default app (M16): a private copy, marked as
// downloaded (security check, 2026-11).

afterAll(() => {
  attachmentTemp.clean()
})

describe('attachment copies', () => {
  it('a safe name, in a private folder of its own', async () => {
    expect(safeFileName('../../evil\\name?.docx')).toBe('name_.docx')
    const path = await attachmentTemp.write('notes.txt', new TextEncoder().encode('hello'))
    expect(basename(path)).toBe('notes.txt')
    expect(readFileSync(path, 'utf8')).toBe('hello')
    expect(basename(dirname(path))).toMatch(/^f-/)
  })

  it.runIf(process.platform === 'win32')('Windows: carries the Mark of the Web (Internet zone)', async () => {
    const path = await attachmentTemp.write('report.docx', new Uint8Array([1, 2, 3]))
    expect(readFileSync(`${path}:Zone.Identifier`, 'utf8')).toBe('[ZoneTransfer]\r\nZoneId=3\r\n')
    // The file itself is untouched.
    expect([...readFileSync(path)]).toEqual([1, 2, 3])
  })

  it.runIf(process.platform === 'darwin')('macOS: carries the quarantine attribute', async () => {
    const path = await attachmentTemp.write('report.docx', new Uint8Array([1, 2, 3]))
    const value = execFileSync('/usr/bin/xattr', ['-p', 'com.apple.quarantine', path], { encoding: 'utf8' })
    expect(value.trim()).toMatch(/^0083;[0-9a-f]+;PaperTidy;$/)
  })
})
