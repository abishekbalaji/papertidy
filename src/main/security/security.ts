import { app, session, type Session } from 'electron'
import { APP_ORIGIN, devCsp, isAllowedRequest } from './security-policy'

/**
 * Rule 8 baseline for every web contents. Must run before `app.whenReady()`.
 * Window-level webPreferences live in SECURE_WEB_PREFERENCES.
 */
export function installSecurity(devOrigin: string | undefined): void {
  app.enableSandbox()
  // Rule 7: nothing here uses the network, so don't look for a proxy either. By default
  // Windows has Chromium ask the local network for one ("wpad") at every start (D-052).
  app.commandLine.appendSwitch('no-proxy-server')

  app.on('web-contents-created', (_event, contents) => {
    contents.setWindowOpenHandler(() => ({ action: 'deny' }))
    contents.on('will-navigate', (event, url) => {
      if (!isAppPage(url, devOrigin)) event.preventDefault()
    })
    contents.on('will-redirect', (event, url) => {
      if (!isAppPage(url, devOrigin)) event.preventDefault()
    })
    contents.on('will-attach-webview', (event) => {
      event.preventDefault()
    })
  })
}

function isAppPage(url: string, devOrigin: string | undefined): boolean {
  return url.startsWith(APP_ORIGIN + '/') || (devOrigin !== undefined && url.startsWith(devOrigin))
}

/** Session-level policy. Call after `app.whenReady()`, before any window loads. */
export function hardenDefaultSession(devOrigin: string | undefined): void {
  hardenSession(session.defaultSession, devOrigin)
}

function hardenSession(ses: Session, devOrigin: string | undefined): void {
  ses.setPermissionRequestHandler((_wc, _permission, callback) => {
    callback(false)
  })
  ses.setPermissionCheckHandler(() => false)

  // Rule 7: only http(s)/ws(s) can leave the machine; allow just the dev server.
  ses.webRequest.onBeforeRequest({ urls: ['*://*/*'] }, (details, callback) => {
    callback({ cancel: !isAllowedRequest(details.url, devOrigin) })
  })

  if (devOrigin) {
    const csp = devCsp(devOrigin)
    ses.webRequest.onHeadersReceived({ urls: [`${devOrigin}/*`] }, (details, callback) => {
      callback({
        responseHeaders: { ...details.responseHeaders, 'Content-Security-Policy': [csp] }
      })
    })
  }
}
