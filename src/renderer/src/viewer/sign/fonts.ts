import caveat from '@fontsource/caveat/files/caveat-latin-400-normal.woff2?url'
import dancing from '@fontsource/dancing-script/files/dancing-script-latin-400-normal.woff2?url'
import greatVibes from '@fontsource/great-vibes/files/great-vibes-latin-400-normal.woff2?url'

/**
 * Handwriting fonts for typed signatures (M7). Bundled woff2 files (SIL OFL
 * 1.1), served from the app's own origin under `font-src 'self'` (rule 7).
 * They are only used to draw a picture of the name; nothing is embedded as text.
 */
export const SIGNATURE_FONTS = [
  { id: 'dancing', label: 'Dancing Script', family: 'PaperTidy Dancing Script', url: dancing },
  { id: 'vibes', label: 'Great Vibes', family: 'PaperTidy Great Vibes', url: greatVibes },
  { id: 'caveat', label: 'Caveat', family: 'PaperTidy Caveat', url: caveat }
] as const

export type SignatureFontId = (typeof SIGNATURE_FONTS)[number]['id']

let loading: Promise<void> | null = null

/** Loads all three once. A font that fails to load falls back to cursive, and the call still resolves. */
export function loadSignatureFonts(): Promise<void> {
  loading ??= Promise.all(
    SIGNATURE_FONTS.map(async (f) => {
      try {
        const face = new FontFace(f.family, `url(${f.url})`)
        document.fonts.add(await face.load())
      } catch (e) {
        console.warn(`signature font ${f.label} did not load`, e)
      }
    })
  ).then(() => undefined)
  return loading
}

export function fontFamily(id: SignatureFontId): string {
  return SIGNATURE_FONTS.find((f) => f.id === id)?.family ?? SIGNATURE_FONTS[0].family
}
