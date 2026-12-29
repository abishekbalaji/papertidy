import { extname } from 'node:path'
import { pathToFileURL } from 'node:url'
import { net, protocol } from 'electron'
import { resolveAppPath } from './app-path'
import { APP_SCHEME, PROD_CSP } from '../security/security-policy'

/**
 * Must run before `app.whenReady()`. `standard` + `secure` give the app a real
 * origin (papertidy://app) so `'self'` in the CSP, fetch() of the WASM and module
 * workers all behave like https.
 */
export function registerAppScheme(): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: APP_SCHEME,
      privileges: { standard: true, secure: true, supportFetchAPI: true, codeCache: true }
    }
  ])
}

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.wasm': 'application/wasm',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf'
}

/**
 * Serves the built renderer from `rootDir` (works inside asar) with the
 * strict CSP. `extra` maps a URL path the build lacks to a file elsewhere
 * (imported OCR languages, M11), or null.
 */
export function handleAppProtocol(rootDir: string, extra?: (path: string) => string | null): void {
  protocol.handle(APP_SCHEME, async (request) => {
    const file = request.method === 'GET' ? resolveAppPath(rootDir, request.url) : null
    if (!file) return new Response('Not found', { status: 404 })

    let upstream = await net.fetch(pathToFileURL(file).toString()).catch(() => null)
    if (!upstream?.ok && extra) {
      const other = extra(new URL(request.url).pathname)
      if (other) upstream = await net.fetch(pathToFileURL(other).toString()).catch(() => null)
    }
    if (!upstream?.ok) return new Response('Not found', { status: 404 })

    const headers = new Headers({
      'Content-Type': MIME[extname(file).toLowerCase()] ?? 'application/octet-stream',
      'Content-Security-Policy': PROD_CSP,
      'X-Content-Type-Options': 'nosniff',
      // Lets workers use SharedArrayBuffer later without loosening anything else.
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Embedder-Policy': 'require-corp',
      'Cross-Origin-Resource-Policy': 'same-origin'
    })
    return new Response(upstream.body, { status: 200, headers })
  })
}
