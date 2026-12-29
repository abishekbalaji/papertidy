/** Command-line flag that enables renderer test hooks (E2E only). */
export const TEST_HOOKS_FLAG = '--papertidy-test-hooks'

/** The project's public page: the source code (AGPL) and the downloads. */
export const PROJECT_URL = 'https://github.com/abishekbalaji/papertidy'
export const DOWNLOAD_URL = `${PROJECT_URL}/releases/latest`

/** URL schemes a PDF link may open outside PaperTidy (after the user confirms). */
export const OPENABLE_LINK_SCHEMES = ['http:', 'https:', 'mailto:'] as const

/**
 * Returns the normalized URL if a link may be opened in the system browser or
 * mail app, or null. Used by the renderer (to decide what to offer) and again
 * by main before calling shell.openExternal, because the renderer is untrusted.
 */
export function openableExternalUrl(raw: string): string | null {
  const trimmed = raw.trim()
  // Control characters and whitespace inside the scheme are classic smuggling tricks.
  // eslint-disable-next-line no-control-regex -- matching control characters is the point
  if (trimmed.length === 0 || trimmed.length > 4096 || /[\u0000-\u001f\u007f]/.test(trimmed)) return null
  let url: URL
  try {
    url = new URL(trimmed)
  } catch {
    return null
  }
  if (!(OPENABLE_LINK_SCHEMES as readonly string[]).includes(url.protocol)) return null
  if ((url.protocol === 'http:' || url.protocol === 'https:') && url.hostname === '') return null
  if (url.protocol === 'mailto:' && url.pathname === '') return null
  return url.href
}

/** For Help > About PaperTidy (M19); a unit test keeps them equal to the installed packages. */
export const LIBRARY_VERSIONS = { mupdf: '1.28.1', tesseract: '7.0.0' } as const
