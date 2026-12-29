import { copyFileSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { OcrModelStore, looksLikeTraineddata } from '../../../src/main/stores/ocr-models'
import { DEFAULT_SETTINGS, sanitizeSettings } from '../../../src/main/stores/settings-store'
import { isOcrCode, sanitizeOcrLanguages } from '../../../src/shared/text/ocr'

const ENG_GZ = join(
  __dirname,
  '../../../node_modules/@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz'
)
const temp = (): string => mkdtempSync(join(tmpdir(), 'papertidy-ocr-models-'))
const BUNDLED = ['eng', 'deu']

/** A model file named `name` in a fresh folder: the real English model, gzipped or not. */
function model(name: string, gzipped: boolean): string {
  const path = join(temp(), name)
  if (gzipped) copyFileSync(ENG_GZ, path)
  else writeFileSync(path, gunzipSync(readFileSync(ENG_GZ)))
  return path
}

describe('OcrModelStore (M11)', () => {
  it('imports a .traineddata file (plain or .gz), lists it, serves it, and removes it', async () => {
    const store = new OcrModelStore(join(temp(), 'tessdata'), BUNDLED)
    expect(await store.list()).toEqual([])
    const a = await store.import(model('chi_sim.traineddata', false))
    const b = await store.import(model('mine.traineddata.gz', true))
    expect(a.code).toBe('chi_sim')
    expect(b.code).toBe('mine')
    expect((await store.list()).map((m) => m.code)).toEqual(['chi_sim', 'mine'])
    // Kept gzipped, readable as the model it was.
    const served = store.fileFor('chi_sim.traineddata.gz')
    expect(served).not.toBeNull()
    expect(looksLikeTraineddata(new Uint8Array(gunzipSync(readFileSync(served ?? ''))))).toBe(true)
    await store.remove('chi_sim')
    expect((await store.list()).map((m) => m.code)).toEqual(['mine'])
    expect(existsSync(served ?? '')).toBe(false)
  })

  it('refuses files that aren’t models, bad names and bundled languages', async () => {
    const store = new OcrModelStore(join(temp(), 'tessdata'), BUNDLED)
    const junk = join(temp(), 'junk.traineddata')
    writeFileSync(junk, 'not a model at all')
    await expect(store.import(junk)).rejects.toThrow('isn’t a Tesseract language file')
    const badGz = join(temp(), 'junk.traineddata.gz')
    writeFileSync(badGz, 'not gzip')
    await expect(store.import(badGz)).rejects.toThrow('isn’t a readable')
    await expect(store.import(model('my lang.traineddata', false))).rejects.toThrow('named like')
    await expect(store.import(model('notes.txt', false))).rejects.toThrow('named like')
    await expect(store.import(model('eng.traineddata', false))).rejects.toThrow('already included')
    expect(await store.list()).toEqual([])
  })

  it('serves only imported model names (never bundled ones or paths)', () => {
    const store = new OcrModelStore(join(temp(), 'tessdata'), BUNDLED)
    expect(store.fileFor('eng.traineddata.gz')).toBeNull()
    expect(store.fileFor('../settings.json')).toBeNull()
    expect(store.fileFor('..\\x.traineddata.gz')).toBeNull()
    expect(store.fileFor('x.traineddata')).toBeNull()
    expect(store.fileFor('fra_old.traineddata.gz')).toMatch(/fra_old\.traineddata\.gz$/)
  })

  it('recognizes a model by its header', () => {
    expect(looksLikeTraineddata(new Uint8Array(gunzipSync(readFileSync(ENG_GZ))))).toBe(true)
    expect(looksLikeTraineddata(new Uint8Array([1, 2]))).toBe(false)
    expect(looksLikeTraineddata(new Uint8Array(100).fill(0))).toBe(false)
  })
})

describe('OCR language settings (M11)', () => {
  it('accepts language codes only, 1 to 6 of them', () => {
    expect(isOcrCode('chi_sim')).toBe(true)
    expect(isOcrCode('../x')).toBe(false)
    expect(isOcrCode('e')).toBe(false)
    expect(sanitizeOcrLanguages(['eng', 'eng', 'deu', 7, '../x'])).toEqual(['eng', 'deu'])
    expect(sanitizeOcrLanguages([])).toBeNull()
    expect(sanitizeOcrLanguages('eng')).toBeNull()
    expect(sanitizeOcrLanguages(['a1', 'b1', 'c1', 'd1', 'e1', 'f1', 'g1'])).toHaveLength(6)
    expect(DEFAULT_SETTINGS.ocrLanguages).toEqual(['eng'])
    expect(sanitizeSettings({ ocrLanguages: ['fra', 'deu'] }).ocrLanguages).toEqual(['fra', 'deu'])
    expect(sanitizeSettings({ ocrLanguages: [] }).ocrLanguages).toEqual(['eng'])
  })
})
