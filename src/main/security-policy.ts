import type { WebPreferences } from 'electron'

export const APP_SCHEME = 'papertidy'
export const APP_HOST = 'app'
export const APP_ORIGIN = `${APP_SCHEME}://${APP_HOST}`

const common = [
  "default-src 'none'",
  // Radix sets inline style attributes; scripts stay strict.
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' blob: data:",
  "font-src 'self'",
  "worker-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
  "frame-src 'none'",
  "object-src 'none'"
]

/** Packaged/built app. MuPDF needs only 'wasm-unsafe-eval', never 'unsafe-eval'. */
export const PROD_CSP = [...common, "script-src 'self' 'wasm-unsafe-eval'", "connect-src 'self'"].join('; ')

/**
 * `pnpm dev` only: Vite's React refresh preamble is an inline script and HMR
 * uses a websocket to the dev server.
 */
export function devCsp(devOrigin: string): string {
  const ws = devOrigin.replace(/^http/, 'ws')
  return [...common, "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'", `connect-src 'self' ${ws}`].join(
    '; '
  )
}

/**
 * Rule 7: the renderer may only reach the app's own origin (plus the Vite dev
 * server in dev). Everything else is cancelled before it leaves the machine.
 */
export function isAllowedRequest(url: string, devOrigin: string | undefined): boolean {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return false
  }
  if (parsed.protocol === `${APP_SCHEME}:`) return parsed.host === APP_HOST
  if (parsed.protocol === 'devtools:' || parsed.protocol === 'blob:' || parsed.protocol === 'data:')
    return true
  if (devOrigin) {
    const dev = new URL(devOrigin)
    if (parsed.host === dev.host && ['http:', 'ws:'].includes(parsed.protocol)) return true
  }
  return false
}

/** Rule 8. Every BrowserWindow spreads this; the preload path is added per window. */
export const SECURE_WEB_PREFERENCES = {
  contextIsolation: true,
  nodeIntegration: false,
  nodeIntegrationInWorker: false,
  nodeIntegrationInSubFrames: false,
  sandbox: true,
  webSecurity: true,
  allowRunningInsecureContent: false,
  webviewTag: false,
  // Off: where the system has no checker (Linux), Electron downloads dictionaries for it (rule 7).
  spellcheck: false
} as const satisfies WebPreferences
