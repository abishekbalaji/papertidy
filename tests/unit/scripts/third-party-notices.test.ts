import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { licenseText, noticesText } from '../../../scripts/third-party-notices'

describe('third-party notices (M20)', () => {
  it('lists every package, sorted, with its licence and text', () => {
    const text = noticesText(
      {
        MIT: [
          { name: 'zustand', versions: ['5.0.15'], paths: ['/z'], license: 'MIT' },
          {
            name: 'comlink',
            versions: ['4.4.2'],
            paths: ['/c'],
            license: 'Apache-2.0',
            homepage: 'https://x'
          }
        ],
        'AGPL-3.0-or-later': [
          { name: 'mupdf', versions: ['1.28.1'], paths: ['/m'], license: 'AGPL-3.0-or-later' }
        ]
      },
      (dir) => (dir === '/m' ? '' : `licence text of ${dir}`)
    )
    expect(text).toContain('GNU Affero General Public License')
    const order = ['comlink 4.4.2', 'mupdf 1.28.1', 'zustand 5.0.15'].map((s) => text.indexOf(s))
    expect(order.every((i) => i > 0)).toBe(true)
    expect([...order].sort((a, b) => a - b)).toEqual(order)
    expect(text).toContain('License: Apache-2.0\nHome: https://x\n\nlicence text of /c')
    expect(text).toContain('(No licence file in the package; its licence is AGPL-3.0-or-later.)')
  })

  it('reads LICENSE, LICENCE.md, COPYING… from a package folder; nothing when there is none', () => {
    const dir = mkdtempSync(join(tmpdir(), 'papertidy-lic-'))
    expect(licenseText(dir)).toBe('')
    writeFileSync(join(dir, 'LICENSE.md'), 'The MIT License\r\nCopyright\r\n')
    writeFileSync(join(dir, 'README.md'), 'not this')
    expect(licenseText(dir)).toBe('The MIT License\nCopyright')
    expect(licenseText(join(dir, 'missing'))).toBe('')
  })
})
