import { create } from 'zustand'
import sansBoldItalic from '@expo-google-fonts/noto-sans/700Bold_Italic/NotoSans_700Bold_Italic.ttf?url'
import sansBold from '@expo-google-fonts/noto-sans/700Bold/NotoSans_700Bold.ttf?url'
import sansItalic from '@expo-google-fonts/noto-sans/400Regular_Italic/NotoSans_400Regular_Italic.ttf?url'
import sans from '@expo-google-fonts/noto-sans/400Regular/NotoSans_400Regular.ttf?url'
import monoBold from '@expo-google-fonts/noto-sans-mono/700Bold/NotoSansMono_700Bold.ttf?url'
import mono from '@expo-google-fonts/noto-sans-mono/400Regular/NotoSansMono_400Regular.ttf?url'
import serifBoldItalic from '@expo-google-fonts/noto-serif/700Bold_Italic/NotoSerif_700Bold_Italic.ttf?url'
import serifBold from '@expo-google-fonts/noto-serif/700Bold/NotoSerif_700Bold.ttf?url'
import serifItalic from '@expo-google-fonts/noto-serif/400Regular_Italic/NotoSerif_400Regular_Italic.ttf?url'
import serif from '@expo-google-fonts/noto-serif/400Regular/NotoSerif_400Regular.ttf?url'
import {
  BUNDLED_FAMILIES,
  fontKey,
  STANDARD_FAMILIES,
  systemFamilies,
  type BundledFontId,
  type FontFamily,
  type FontRef
} from '@shared/text/fonts'

/** Bundled Noto fonts (OFL), served from the app's own origin (rule 7). */
const BUNDLED: Readonly<Record<BundledFontId, string>> = {
  'noto-sans': sans,
  'noto-sans-bold': sansBold,
  'noto-sans-italic': sansItalic,
  'noto-sans-bold-italic': sansBoldItalic,
  'noto-serif': serif,
  'noto-serif-bold': serifBold,
  'noto-serif-italic': serifItalic,
  'noto-serif-bold-italic': serifBoldItalic,
  'noto-sans-mono': mono,
  'noto-sans-mono-bold': monoBold
}

/** A bundled font's URL in the app (for the editor's CSS preview). */
export function bundledFontUrl(id: BundledFontId): string {
  return BUNDLED[id]
}

const bytesCache = new Map<string, Promise<Uint8Array>>()
const MAX_CACHED = 12

/**
 * A font's file, for the engine to embed (undefined for the standard 14,
 * which aren't embedded). Cached: the same font is sent with every edit.
 */
export function fontBytes(ref: FontRef): Promise<Uint8Array | undefined> {
  if (ref.kind === 'standard') return Promise.resolve(undefined)
  const key = fontKey(ref)
  let p = bytesCache.get(key)
  if (!p) {
    p =
      ref.kind === 'bundled'
        ? fetch(BUNDLED[ref.id]).then(async (r) => new Uint8Array(await r.arrayBuffer()))
        : window.papertidy.fonts.read(ref.path).then((b) => new Uint8Array(b))
    p.catch(() => bytesCache.delete(key))
    bytesCache.set(key, p)
    while (bytesCache.size > MAX_CACHED) {
      const oldest = bytesCache.keys().next().value
      if (oldest === undefined) break
      bytesCache.delete(oldest)
    }
  } else {
    bytesCache.delete(key)
    bytesCache.set(key, p)
  }
  return p
}

/** The font menu: standard, bundled, then this computer's fonts (loaded on first use). */
export const useFontFamilies = create<{ readonly system: readonly FontFamily[] | null }>(() => ({
  system: null
}))

let loading: Promise<void> | null = null

export function loadSystemFonts(): Promise<void> {
  loading ??= window.papertidy.fonts
    .system()
    .then((faces) => {
      useFontFamilies.setState({ system: systemFamilies(faces) })
    })
    .catch(() => {
      useFontFamilies.setState({ system: [] })
    })
  return loading
}

export const BUILT_IN_FAMILIES: readonly FontFamily[] = [...STANDARD_FAMILIES, ...BUNDLED_FAMILIES]

/** The family a font belongs to (for showing a choice), or null. */
export function familyOf(ref: FontRef, system: readonly FontFamily[] | null): FontFamily | null {
  const key = fontKey(ref)
  return (
    [...BUILT_IN_FAMILIES, ...(system ?? [])].find((f) =>
      [f.regular, f.bold, f.italic, f.boldItalic].some((r) => r && fontKey(r) === key)
    ) ?? null
  )
}
