import { BUNDLED_FAMILIES, type FontRef } from '@shared/text/fonts'
import type { TextStyle } from './content-store'
import { bundledFontUrl } from './font-source'

/**
 * CSS for previewing text while it is typed (M8): the same font where the
 * browser can have it (bundled Noto loaded as web fonts from the app's
 * origin, system fonts by family name), a metric match for the standard 14.
 */
const STANDARD_CSS: Readonly<Record<string, string>> = {
  Helvetica: 'Helvetica, Arial, "Liberation Sans", sans-serif',
  Times: '"Times New Roman", Times, "Liberation Serif", serif',
  Courier: '"Courier New", Courier, "Liberation Mono", monospace'
}

const loaded = new Set<string>()

/** Makes a bundled face available to CSS as "PaperTidy <family>" with its weight and style. */
function loadBundled(ref: FontRef, family: string, bold: boolean, italic: boolean): void {
  if (ref.kind !== 'bundled' || loaded.has(ref.id)) return
  loaded.add(ref.id)
  const face = new FontFace(`PaperTidy ${family}`, `url(${bundledFontUrl(ref.id)})`, {
    weight: bold ? '700' : '400',
    style: italic ? 'italic' : 'normal'
  })
  face.load().then(
    (f) => {
      document.fonts.add(f)
    },
    () => undefined
  )
}

export function textCss(
  style: TextStyle,
  font: FontRef
): { fontFamily: string; fontWeight: number; fontStyle: string } {
  const bundled = BUNDLED_FAMILIES.some((f) => f.name === style.family)
  if (bundled) loadBundled(font, style.family, style.bold, style.italic)
  const family = STANDARD_CSS[style.family] ?? (bundled ? `"PaperTidy ${style.family}"` : `"${style.family}"`)
  return {
    fontFamily: `${family}, sans-serif`,
    fontWeight: style.bold ? 700 : 400,
    fontStyle: style.italic ? 'italic' : 'normal'
  }
}

export const rgbCss = (c: readonly number[]): string =>
  `rgb(${Math.round((c[0] ?? 0) * 255)} ${Math.round((c[1] ?? 0) * 255)} ${Math.round((c[2] ?? 0) * 255)})`
