import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { carryOverFromFolio } from '../../../src/main/app/carry-over'

let root: string
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'papertidy-carry-'))
})
afterEach(() => {
  rmSync(root, { recursive: true, force: true })
})

function folio(): void {
  mkdirSync(join(root, 'folio', 'signatures'), { recursive: true })
  mkdirSync(join(root, 'folio', 'recovery'))
  writeFileSync(join(root, 'folio', 'settings.json'), '{"theme":"dark"}')
  writeFileSync(join(root, 'folio', 'signatures', 'index.sig'), 'sealed')
  writeFileSync(join(root, 'folio', 'recovery', 'a.pdf'), 'x')
  writeFileSync(join(root, 'folio', 'Local State'), 'key')
}

describe('carrying over what Folio kept (D-049)', () => {
  it('copies it on the first start, without the recovery folder, and leaves the original', () => {
    folio()
    const r = carryOverFromFolio(join(root, 'papertidy'))
    expect(r).toEqual({ copied: ['settings.json', 'signatures', 'Local State'], failed: [] })
    expect(readFileSync(join(root, 'papertidy', 'signatures', 'index.sig'), 'utf8')).toBe('sealed')
    expect(existsSync(join(root, 'papertidy', 'recovery'))).toBe(false)
    expect(readFileSync(join(root, 'folio', 'settings.json'), 'utf8')).toBe('{"theme":"dark"}')
  })

  it('does it once', () => {
    folio()
    carryOverFromFolio(join(root, 'papertidy'))
    writeFileSync(join(root, 'papertidy', 'settings.json'), '{"theme":"light"}')
    expect(carryOverFromFolio(join(root, 'papertidy'))).toBeNull()
    expect(readFileSync(join(root, 'papertidy', 'settings.json'), 'utf8')).toBe('{"theme":"light"}')
  })

  it('does nothing without a Folio folder, or with another profile folder', () => {
    expect(carryOverFromFolio(join(root, 'papertidy'))).toBeNull()
    folio()
    expect(carryOverFromFolio(join(root, 'elsewhere'))).toBeNull()
    expect(existsSync(join(root, 'elsewhere'))).toBe(false)
  })
})
