import { describe, expect, it } from 'vitest'
import { formatPdfDate, formatXmpDate, parsePdfDate } from '../../../src/shared/document/pdf-date'
import {
  ALL_PERMISSIONS,
  permissionsFrom,
  permissionsValue,
  restricts,
  securityProblem,
  securityWriteOptions,
  type SecuritySpec
} from '../../../src/shared/document/security'

describe('PDF dates (M13)', () => {
  it('parses full, partial and zoned dates', () => {
    expect(parsePdfDate("D:20260115093000+01'00'")?.date.toISOString()).toBe('2026-01-15T08:30:00.000Z')
    expect(parsePdfDate("D:20260115093000+01'00'")?.offset).toBe(60)
    expect(parsePdfDate('D:20260201120000Z')).toMatchObject({ offset: 0 })
    expect(parsePdfDate("D:20260201120000-05'30")?.offset).toBe(-330)
    expect(parsePdfDate('D:2026')?.date.toISOString()).toBe('2026-01-01T00:00:00.000Z')
    expect(parsePdfDate('20261028')?.offset).toBeNull()
  })

  it('refuses what isn’t a date', () => {
    for (const s of ['', 'yesterday', 'D:20261332', 'D:20260231', 'D:2026010125'])
      expect(parsePdfDate(s), s).toBeNull()
  })

  it('formats for Info and for XMP, round trip', () => {
    const d = new Date(Date.UTC(2026, 9, 28, 9, 5, 7))
    expect(formatPdfDate(d, 60)).toBe("D:20261028100507+01'00'")
    expect(formatPdfDate(d, -330)).toBe("D:20261028033507-05'30'")
    expect(formatXmpDate(d, 0)).toBe('2026-10-28T09:05:07+00:00')
    expect(parsePdfDate(formatPdfDate(d, 120))?.date.getTime()).toBe(d.getTime())
  })
})

type Locked = Extract<SecuritySpec, { kind: 'password' }>

const restricted: Locked = {
  kind: 'password',
  method: 'aes-256',
  openPassword: 'open',
  permissionsPassword: 'owner',
  permissions: { ...ALL_PERMISSIONS, copy: false, print: 'low' }
}

describe('security rules (M13)', () => {
  it('permission bits both ways; reserved bits set; comments include forms', () => {
    expect(permissionsValue(ALL_PERMISSIONS)).toBe(-4)
    const none = {
      print: 'none',
      copy: false,
      edit: false,
      comments: false,
      fillForms: false,
      assemble: false,
      accessibility: false
    } as const
    expect(permissionsValue(none)).toBe(-3904)
    expect(permissionsFrom(permissionsValue(restricted.permissions))).toEqual({
      ...ALL_PERMISSIONS,
      copy: false,
      print: 'low'
    })
    expect(permissionsFrom(permissionsValue({ ...none, comments: true })).fillForms).toBe(true)
    expect(restricts(ALL_PERMISSIONS)).toBe(false)
    expect(restricts({ ...ALL_PERMISSIONS, print: 'low' })).toBe(true)
  })

  it('checks a choice', () => {
    expect(securityProblem(restricted)).toBeNull()
    expect(securityProblem({ kind: 'none' })).toBeNull()
    const p = (over: Partial<Locked>): string | null => securityProblem({ ...restricted, ...over })
    expect(p({ openPassword: null, permissionsPassword: null })).toContain('Set an open password')
    expect(p({ permissionsPassword: 'open' })).toContain('different')
    expect(p({ permissionsPassword: null })).toContain('needs a permissions password')
    expect(p({ permissionsPassword: null, permissions: ALL_PERMISSIONS })).toBeNull()
    expect(p({ openPassword: '' })).toContain('can’t be empty')
    expect(p({ openPassword: 'a,b' })).toContain('comma')
    expect(p({ openPassword: 'x'.repeat(128) })).toContain('too long')
    expect(p({ method: 'aes-128', openPassword: 'пароль' })).toContain('AES 256-bit')
    expect(p({ method: 'aes-128', openPassword: 'pässwörd' })).toBeNull()
    expect(p({ openPassword: 'пароль' })).toBeNull()
  })

  it('MuPDF write options', () => {
    expect(securityWriteOptions({ kind: 'none' })).toBe('encrypt=none')
    expect(securityWriteOptions(restricted)).toBe(
      `encrypt=aes-256,user-password=open,owner-password=owner,permissions=${permissionsValue({ ...ALL_PERMISSIONS, copy: false, print: 'low' })}`
    )
    // No permissions password: nothing can be restricted.
    expect(
      securityWriteOptions({
        ...restricted,
        permissionsPassword: null
      })
    ).toBe('encrypt=aes-256,user-password=open,owner-password=open,permissions=-4')
  })
})
