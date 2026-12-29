import { beforeAll, describe, expect, it } from 'vitest'
import type { MupdfModule } from '../../src/engine/engine'
import { Engine } from '../../src/engine/engine'
import { loadMupdf } from '../../src/engine/core/load-mupdf'
import {
  ALL_PERMISSIONS,
  permissionsFrom,
  permissionsValue,
  securityWriteOptions,
  type Permissions,
  type SecuritySpec
} from '../../src/shared/document/security'
import { fixture } from '../support/fixtures'
import { openPdf, save, saveForInterop } from './helpers'

// M13 spike S63: MuPDF's encryption through write options. Every method,
// password combination and permission bit, read back in PaperTidy (and, outside
// this test, by pypdf: see PROGRESS M13).

let mupdf: MupdfModule
const log = (...a: unknown[]): void => {
  process.stdout.write(`SPIKE ${a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ')}\n`)
}

beforeAll(async () => {
  mupdf = await loadMupdf()
  mupdf.setLog(null)
})

const encrypt = (spec: SecuritySpec): Uint8Array =>
  save(openPdf(mupdf, fixture('simple').bytes()), `garbage=1,compress,${securityWriteOptions(spec)}`)

/** The /P value stored in the file. */
function storedP(bytes: Uint8Array, password: string): number {
  const doc = openPdf(mupdf, bytes)
  doc.authenticatePassword(password)
  return doc.getTrailer().get('Encrypt').get('P').asNumber() | 0
}

const ONE_AT_A_TIME: [string, Permissions][] = [
  [
    'nothing',
    {
      print: 'none',
      copy: false,
      edit: false,
      comments: false,
      fillForms: false,
      assemble: false,
      accessibility: false
    }
  ],
  ['print low', { ...ALL_PERMISSIONS, print: 'low' }],
  ['no print', { ...ALL_PERMISSIONS, print: 'none' }],
  ['no copy', { ...ALL_PERMISSIONS, copy: false }],
  ['no edit', { ...ALL_PERMISSIONS, edit: false }],
  ['forms but no comments', { ...ALL_PERMISSIONS, comments: false }],
  ['no comments or forms', { ...ALL_PERMISSIONS, comments: false, fillForms: false }],
  ['no assemble', { ...ALL_PERMISSIONS, assemble: false }],
  ['no accessibility', { ...ALL_PERMISSIONS, accessibility: false }]
]

describe('M13 spikes', () => {
  it('S63 methods and password combinations: who opens, as what, and the method reported', () => {
    const rows: Record<string, unknown> = {}
    for (const method of ['aes-256', 'aes-128'] as const) {
      const both = encrypt({
        kind: 'password',
        method,
        openPassword: 'open-1',
        permissionsPassword: 'owner-1',
        permissions: { ...ALL_PERMISSIONS, copy: false }
      })
      const openOnly = encrypt({
        kind: 'password',
        method,
        openPassword: 'open-2',
        permissionsPassword: null,
        permissions: ALL_PERMISSIONS
      })
      const ownerOnly = encrypt({
        kind: 'password',
        method,
        openPassword: null,
        permissionsPassword: 'owner-3',
        permissions: { ...ALL_PERMISSIONS, edit: false }
      })
      const e = new Engine(mupdf)
      const r = {
        both: {
          none: e.open('a', both),
          user: e.open('b', both, 'open-1'),
          owner: e.open('c', both, 'owner-1'),
          wrong: e.open('d', both, 'nope')
        },
        openOnly: e.open('e', openOnly, 'open-2'),
        ownerOnly: { none: e.open('f', ownerOnly), owner: e.open('g', ownerOnly, 'owner-3') }
      }
      expect(r.both.none).toMatchObject({ ok: false, error: { code: 'PASSWORD_REQUIRED' } })
      expect(r.both.wrong).toMatchObject({ ok: false, error: { code: 'WRONG_PASSWORD' } })
      expect(r.both.user).toMatchObject({
        ok: true,
        value: { authenticatedAs: 'user', permissions: { copy: false, print: true } }
      })
      expect(r.both.owner).toMatchObject({
        ok: true,
        value: { authenticatedAs: 'owner', permissions: { copy: true } }
      })
      expect(r.openOnly).toMatchObject({
        ok: true,
        value: { encrypted: true, permissions: { copy: true, edit: true } }
      })
      // The empty password opens nothing (PaperTidy uses the open password as the owner password too).
      expect(openPdf(mupdf, openOnly).authenticatePassword(''), `${method} open only`).toBe(0)
      expect(r.ownerOnly.none).toMatchObject({
        ok: true,
        value: { encrypted: true, authenticatedAs: 'none', permissions: { edit: false } }
      })
      expect(r.ownerOnly.owner).toMatchObject({
        ok: true,
        value: { authenticatedAs: 'owner', permissions: { edit: true } }
      })
      rows[method] = openPdf(mupdf, both).getMetaData('encryption')
      if (method === 'aes-256') {
        saveForInterop('m13-spike-both.pdf', both)
        saveForInterop('m13-spike-owner-only.pdf', ownerOnly)
      } else saveForInterop('m13-spike-aes128.pdf', both)
    }
    log('S63 methods', rows)
    expect(rows['aes-256']).toBe('Standard V5 R6 256-bit AES')
    expect(rows['aes-128']).toBe('Standard V4 R4 128-bit AES')
  })

  it('S63 every permission bit is written as asked and read back by MuPDF', () => {
    const table: Record<string, unknown> = {}
    for (const [name, p] of ONE_AT_A_TIME) {
      const bytes = encrypt({
        kind: 'password',
        method: 'aes-256',
        openPassword: 'u',
        permissionsPassword: 'o',
        permissions: p
      })
      const P = storedP(bytes, 'u')
      const asUser = new Engine(mupdf).open('x', bytes, 'u')
      table[name] = {
        asked: permissionsValue(p),
        stored: P,
        mupdf: asUser.ok ? asUser.value.permissions : null
      }
      expect(P, name).toBe(permissionsValue(p))
      expect(permissionsFrom(P), name).toEqual(p)
      if (!asUser.ok) continue
      const m = asUser.value.permissions
      expect(m.print, name).toBe(p.print !== 'none')
      expect(m['print-hq'], name).toBe(p.print === 'high')
      expect(m.copy, name).toBe(p.copy)
      expect(m.edit, name).toBe(p.edit)
      expect(m.annotate, name).toBe(p.comments)
      // MuPDF's 'form' reads only bit 9, which PaperTidy sets whenever comments or forms are allowed.
      expect(m.form, name).toBe(p.fillForms || p.comments)
      expect(m.assemble, name).toBe(p.assemble)
      expect(m.accessibility, name).toBe(p.accessibility)
    }
    log('S63 permissions', table)
  })

  it('S63 passwords with spaces, = and non-Latin letters (AES-256); removing encryption', () => {
    for (const pw of ['with space', 'a=b', 'pässwörd', 'пароль', '密码']) {
      const bytes = encrypt({
        kind: 'password',
        method: 'aes-256',
        openPassword: pw,
        permissionsPassword: null,
        permissions: ALL_PERMISSIONS
      })
      const e = new Engine(mupdf)
      expect(e.open('a', bytes, pw), pw).toMatchObject({ ok: true })
      expect(e.open('b', bytes, `${pw}x`), pw).toMatchObject({ ok: false, error: { code: 'WRONG_PASSWORD' } })
    }
    const enc = encrypt({
      kind: 'password',
      method: 'aes-256',
      openPassword: 'gone',
      permissionsPassword: 'o',
      permissions: ALL_PERMISSIONS
    })
    const doc = openPdf(mupdf, enc)
    doc.authenticatePassword('o')
    const plain = save(doc, `garbage=1,compress,${securityWriteOptions({ kind: 'none' })}`)
    expect(new Engine(mupdf).open('p', plain)).toMatchObject({ ok: true, value: { encrypted: false } })
  })

  it('S63 a file opened with the open password only can be re-saved, keeping its encryption', () => {
    const bytes = encrypt({
      kind: 'password',
      method: 'aes-256',
      openPassword: 'u',
      permissionsPassword: 'o',
      permissions: { ...ALL_PERMISSIONS, copy: false }
    })
    const doc = openPdf(mupdf, bytes)
    doc.authenticatePassword('u')
    const again = save(doc, 'garbage=1,compress')
    expect(storedP(again, 'u')).toBe(permissionsValue({ ...ALL_PERMISSIONS, copy: false }))
    expect(new Engine(mupdf).open('a', again, 'o')).toMatchObject({
      ok: true,
      value: { authenticatedAs: 'owner' }
    })
  })
})
