import { describe, expect, it } from 'vitest'
import { makeDefaultPdfApp, type DefaultAppDeps } from '../../../src/main/app/default-app'

function deps(platform: NodeJS.Platform, opts: { isPackaged?: boolean; fail?: boolean } = {}) {
  const calls: string[] = []
  const d: DefaultAppDeps = {
    platform,
    isPackaged: opts.isPackaged ?? true,
    openExternal: (url) => {
      calls.push(`open ${url}`)
      return opts.fail ? Promise.reject(new Error('no')) : Promise.resolve()
    },
    run: (file, args) => {
      calls.push(`run ${file} ${args.join(' ')}`)
      return opts.fail ? Promise.reject(new Error('no')) : Promise.resolve()
    }
  }
  return { d, calls }
}

describe('makeDefaultPdfApp (M19)', () => {
  it('Windows: opens Default apps at PaperTidy (the plain page in development)', async () => {
    const a = deps('win32')
    expect((await makeDefaultPdfApp(a.d)).ok).toBe(true)
    expect(a.calls).toEqual(['open ms-settings:defaultapps?registeredAppUser=PaperTidy'])
    const b = deps('win32', { isPackaged: false })
    expect((await makeDefaultPdfApp(b.d)).message).toContain('development')
    expect(b.calls).toEqual(['open ms-settings:defaultapps'])
    expect((await makeDefaultPdfApp(deps('win32', { fail: true }).d)).ok).toBe(false)
  })

  it('macOS explains the Finder steps; Linux runs xdg-mime', async () => {
    const mac = deps('darwin')
    const r = await makeDefaultPdfApp(mac.d)
    expect(r).toMatchObject({ ok: false })
    expect(r.message).toContain('Get Info')
    expect(mac.calls).toEqual([])
    const linux = deps('linux')
    expect((await makeDefaultPdfApp(linux.d)).ok).toBe(true)
    expect(linux.calls).toEqual(['run xdg-mime default papertidy.desktop application/pdf'])
    expect((await makeDefaultPdfApp(deps('linux', { fail: true }).d)).message).toContain('xdg-mime')
  })
})
