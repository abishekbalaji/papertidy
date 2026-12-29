/** What Preferences > Make PaperTidy the Default PDF App did (M19, D-042). */
export interface DefaultAppResult {
  readonly ok: boolean
  readonly message: string
}

export interface DefaultAppDeps {
  readonly platform: NodeJS.Platform
  readonly isPackaged: boolean
  /** Electron's shell.openExternal. */
  openExternal(url: string): Promise<void>
  /** Runs a program and resolves when it exits successfully. */
  run(file: string, args: readonly string[]): Promise<void>
}

/**
 * Makes PaperTidy the default PDF app, as far as each system allows:
 * - Windows doesn't let an app make itself the default. PaperTidy opens
 *   Settings > Default apps at PaperTidy (the installer registers it there;
 *   scripts/installer.nsh), where the owner picks it for .pdf.
 * - macOS has no way to do it without native code: PaperTidy says how in Finder.
 * - Linux: `xdg-mime default papertidy.desktop application/pdf`.
 */
export async function makeDefaultPdfApp(deps: DefaultAppDeps): Promise<DefaultAppResult> {
  switch (deps.platform) {
    case 'win32':
      try {
        await deps.openExternal(
          deps.isPackaged ? 'ms-settings:defaultapps?registeredAppUser=PaperTidy' : 'ms-settings:defaultapps'
        )
        return {
          ok: true,
          message: deps.isPackaged
            ? 'Windows Settings is open at PaperTidy. Choose PaperTidy for .pdf there.'
            : 'Windows Settings is open at Default apps. (A development build isn’t registered.)'
        }
      } catch {
        return { ok: false, message: 'Couldn’t open Windows Settings. Open Settings > Apps > Default apps.' }
      }
    case 'darwin':
      return {
        ok: false,
        message:
          'macOS asks you to do this in Finder: select a PDF, choose File > Get Info, pick PaperTidy under “Open with”, then Change All…'
      }
    case 'linux':
      try {
        await deps.run('xdg-mime', ['default', 'papertidy.desktop', 'application/pdf'])
        return { ok: true, message: 'PaperTidy is now the default app for PDFs.' }
      } catch {
        return {
          ok: false,
          message:
            'Couldn’t set it (xdg-mime is missing, or PaperTidy has no desktop entry, as with an AppImage that isn’t integrated). Use your desktop’s Default Applications settings.'
        }
      }
    default:
      return { ok: false, message: 'Use your system’s settings to choose the default PDF app.' }
  }
}
