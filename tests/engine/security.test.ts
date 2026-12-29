import { beforeAll, describe, expect, it } from 'vitest'
import { provideMupdf } from '../../src/engine/annotations/annotations'
import type { MupdfModule } from '../../src/engine/engine'
import { Engine } from '../../src/engine/engine'
import { loadMupdf } from '../../src/engine/core/load-mupdf'
import { applySecurity, SecurityError } from '../../src/engine/document/security'
import { ALL_PERMISSIONS, permissionsFrom, type SecuritySpec } from '../../src/shared/document/security'
import { fixture } from '../support/fixtures'
import { openPdf, saveForInterop } from '../spikes/helpers'

let mupdf: MupdfModule

beforeAll(async () => {
  mupdf = await loadMupdf()
  mupdf.setLog(null)
  provideMupdf(mupdf)
})

type Locked = Extract<SecuritySpec, { kind: 'password' }>

const OPEN: Locked = {
  kind: 'password',
  method: 'aes-256',
  openPassword: 'papertidy-open',
  permissionsPassword: null,
  permissions: ALL_PERMISSIONS
}
const RESTRICTED: Locked = {
  kind: 'password',
  method: 'aes-256',
  openPassword: null,
  permissionsPassword: 'folio-owner',
  permissions: {
    ...ALL_PERMISSIONS,
    copy: false,
    edit: false,
    comments: false,
    fillForms: false,
    print: 'low'
  }
}

function code(fn: () => unknown): string | null {
  try {
    fn()
    return null
  } catch (err) {
    return err instanceof SecurityError ? err.code : String(err)
  }
}

const P = (bytes: Uint8Array, pw: string): number => {
  const d = openPdf(mupdf, bytes)
  d.authenticatePassword(pw)
  return d.getTrailer().get('Encrypt').get('P').asNumber() | 0
}

describe('changing security (M13)', () => {
  it('acceptance files: an open password; and restrictions without one', () => {
    const open = applySecurity(fixture('properties').bytes(), undefined, OPEN)
    saveForInterop('m13-open-password.pdf', open)
    const e = new Engine(mupdf)
    expect(e.open('a', open)).toMatchObject({ ok: false, error: { code: 'PASSWORD_REQUIRED' } })
    expect(e.open('b', open, 'papertidy-open')).toMatchObject({ ok: true, value: { encrypted: true } })
    // Nothing else opens it: not the empty password as user or as owner (MuPDF would leave
    // the owner password empty without one; pypdf found that opening the file).
    expect(openPdf(mupdf, open).authenticatePassword('')).toBe(0)

    const restricted = applySecurity(fixture('properties').bytes(), undefined, RESTRICTED)
    saveForInterop('m13-restricted.pdf', restricted)
    const r = e.open('c', restricted)
    expect(r).toMatchObject({
      ok: true,
      value: {
        authenticatedAs: 'none',
        permissions: { copy: false, edit: false, print: true, 'print-hq': false }
      }
    })
    expect(permissionsFrom(P(restricted, ''))).toEqual(RESTRICTED.permissions)
    // The pages are untouched (the rewrite keeps everything else).
    expect(openPdf(mupdf, restricted).countPages()).toBe(4)
  })

  it('changing a restricted document needs its permissions password', () => {
    const src = fixture('ownerRestricted').bytes()
    expect(code(() => applySecurity(src, undefined, { kind: 'none' }))).toBe('PERMISSION_DENIED')
    expect(code(() => applySecurity(src, 'not-it', { kind: 'none' }))).toBe('PERMISSION_DENIED')
    const plain = applySecurity(src, fixture('ownerRestricted').ownerPassword, { kind: 'none' })
    expect(new Engine(mupdf).open('p', plain)).toMatchObject({ ok: true, value: { encrypted: false } })
  })

  it('an encrypted document needs its password; a bad choice is refused', () => {
    const f = fixture('userPassword')
    expect(code(() => applySecurity(f.bytes(), undefined, OPEN))).toBe('PASSWORD_REQUIRED')
    expect(code(() => applySecurity(f.bytes(), 'wrong', OPEN))).toBe('WRONG_PASSWORD')
    // Opened with the open password: its permissions are all granted, so it may change.
    expect(code(() => applySecurity(f.bytes(), f.userPassword, OPEN))).toBeNull()
    expect(
      code(() => applySecurity(fixture('simple').bytes(), undefined, { ...OPEN, openPassword: '' }))
    ).toBe('BAD_VALUE')
  })

  it('unlocking an open document with its permissions password lifts the restrictions', () => {
    const e = new Engine(mupdf)
    expect(e.open('r', fixture('ownerRestricted').bytes())).toMatchObject({
      ok: true,
      value: { permissions: { edit: false } }
    })
    const edit = {
      kind: 'setMetadata' as const,
      title: 'T',
      author: '',
      subject: '',
      keywords: '',
      at: 0,
      offset: 0
    }
    expect(e.apply('r', edit)).toMatchObject({ ok: false, error: { code: 'PERMISSION_DENIED' } })
    expect(e.authenticate('r', 'not-it')).toMatchObject({ ok: false, error: { code: 'WRONG_PASSWORD' } })
    expect(e.authenticate('r', fixture('ownerRestricted').ownerPassword ?? '')).toMatchObject({
      ok: true,
      value: { authenticatedAs: 'owner', permissions: { edit: true, copy: true } }
    })
    expect(e.apply('r', edit)).toMatchObject({ ok: true })
  })
})
