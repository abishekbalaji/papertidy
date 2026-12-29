import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { suggestedSavePath } from '../../../src/main/files/save-paths'
import { DEFAULT_SETTINGS, sanitizeSettings } from '../../../src/main/stores/settings-store'
import {
  DEFAULT_OPTIMIZE_SETTINGS,
  PRESETS,
  formatSize,
  imageSettingsProblem,
  optionsFor,
  sanitizeOptimizeSettings
} from '../../../src/shared/convert/optimize'

describe('optimize settings (M12)', () => {
  it('presets: lossless keeps images; each lossy preset brings images down further', () => {
    expect(PRESETS.lossless).toBeNull()
    const order = [PRESETS.high, PRESETS.balanced, PRESETS.smallest]
    for (const p of order) expect(p && imageSettingsProblem(p)).toBeNull()
    expect(order.map((p) => p?.targetDpi)).toEqual([300, 150, 100])
    expect(order.map((p) => p?.jpegQuality)).toEqual([85, 75, 55])
  })

  it('checks custom settings', () => {
    expect(imageSettingsProblem({ downsampleAbove: 200, targetDpi: 150, jpegQuality: 70 })).toBeNull()
    expect(imageSettingsProblem({ downsampleAbove: 100, targetDpi: 150, jpegQuality: 70 })).toContain(
      'at least 150'
    )
    expect(imageSettingsProblem({ downsampleAbove: 200, targetDpi: 20, jpegQuality: 70 })).toContain(
      '50–1200'
    )
    expect(imageSettingsProblem({ downsampleAbove: 200, targetDpi: 150, jpegQuality: 100 })).toContain(
      '10–95'
    )
    expect(imageSettingsProblem({ downsampleAbove: 200.5, targetDpi: 150, jpegQuality: 70 })).not.toBeNull()
  })

  it('options from a choice', () => {
    expect(optionsFor({ ...DEFAULT_OPTIMIZE_SETTINGS, preset: 'lossless', grayscale: true })).toEqual({
      images: null,
      grayscale: true
    })
    const custom = { downsampleAbove: 300, targetDpi: 200, jpegQuality: 60 }
    expect(optionsFor({ preset: 'custom', custom, grayscale: false }).images).toEqual(custom)
  })

  it('kept in the settings: Balanced by default; bad values fall back', () => {
    expect(DEFAULT_SETTINGS.optimize.preset).toBe('balanced')
    expect(sanitizeOptimizeSettings({ preset: 'smallest', custom: {}, grayscale: true })).toEqual({
      preset: 'smallest',
      custom: DEFAULT_OPTIMIZE_SETTINGS.custom,
      grayscale: true
    })
    expect(sanitizeOptimizeSettings({ preset: 'huge', custom: {}, grayscale: true })).toBeNull()
    expect(sanitizeSettings({ optimize: 'x' }).optimize).toEqual(DEFAULT_OPTIMIZE_SETTINGS)
    const custom = { downsampleAbove: 300, targetDpi: 200, jpegQuality: 60 }
    expect(
      sanitizeSettings({ optimize: { preset: 'custom', custom, grayscale: false } }).optimize.custom
    ).toEqual(custom)
  })

  it('formats sizes', () => {
    expect(formatSize(1349)).toBe('1,349 bytes')
    expect(formatSize(230_808)).toBe('231 KB')
    expect(formatSize(9_247_075)).toBe('9.2 MB')
    expect(formatSize(82_449_485)).toBe('82 MB')
  })

  it('suggests name_optimized.pdf for an optimized document', () => {
    expect(suggestedSavePath(join('docs', 'scan.pdf'), 'optimized')).toBe(join('docs', 'scan_optimized.pdf'))
    expect(suggestedSavePath(null, 'optimized', 'Merged.pdf')).toBe('Merged_optimized.pdf')
    expect(suggestedSavePath(null, 'copy', 'Merged.pdf')).toBe('Merged.pdf')
  })
})
