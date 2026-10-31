# Installing Folio

Folio's builds are **unsigned**: there is no paid Apple or Microsoft signing certificate. Each system warns the first time you open an unsigned app, and the steps below get past that once. The builds come from GitHub Actions: open the repository's **Actions** tab, then the latest **Build** run, and download **Folio-Windows**, **Folio-macOS** or **Folio-Linux** under Artifacts (each is a zip).

## Windows (10 and 11, x64)

- **Installer:** `Folio-Setup-<version>.exe`.
  1. Run it. SmartScreen says *"Windows protected your PC"*: choose **More info**, then **Run anyway**.
  2. It installs for you alone, by default in `%LOCALAPPDATA%\Programs\Folio`, and adds Folio to **Open with** for PDFs.
  3. To make Folio the default, use **Edit > Preferences > Make Folio the Default PDF App…**, which opens Settings at Folio.
  4. Uninstall from **Settings > Apps > Installed apps**.
- **Portable:** `Folio-<version>-portable.exe` runs without installing (SmartScreen asks the same way). It unpacks itself to a temporary folder each time it starts.
  - Its settings are kept in the same place as the installed app's.
  - It isn't registered for PDFs, and its command-line launcher isn't usable. Use the installer for those.

## macOS (12 Monterey or later)

1. Use `Folio-<version>-mac-arm64.dmg` for Apple silicon (M1 and later) and `Folio-<version>-mac-x64.dmg` for Intel Macs.
2. Open the dmg and drag **Folio** to **Applications**.
3. The first time, macOS refuses an unsigned app. Either:
   - **Control-click** (or right-click) Folio in Applications, choose **Open**, then **Open** again. On macOS 15 Sequoia and later that's not enough: after the first refusal, go to **System Settings > Privacy & Security** and choose **Open Anyway** next to Folio.
   - or, in Terminal: `xattr -dr com.apple.quarantine /Applications/Folio.app`
4. To make Folio the default for PDFs: in Finder, select a PDF, choose **File > Get Info**, pick **Folio** under **Open with**, then **Change All…**.

## Linux (x64)

- **AppImage:** `Folio-<version>-linux-x86_64.AppImage`.
  1. Run `chmod +x Folio-*.AppImage`, then `./Folio-*.AppImage`.
  2. It needs FUSE 2. On Ubuntu 24.04 that's `sudo apt install libfuse2t64`; on older Ubuntu and Debian, `libfuse2`.
  3. An AppImage isn't added to your menus or registered for PDFs unless your desktop integrates it (for example with AppImageLauncher).
- **Debian or Ubuntu package:** `sudo apt install ./Folio-<version>-linux-amd64.deb`.
  - It installs to `/opt/Folio`, adds Folio to your menus and registers it for PDFs (`folio.desktop`).
  - **Preferences > Make Folio the Default PDF App** runs `xdg-mime default folio.desktop application/pdf`.
  - Remove it with `sudo apt remove folio`.

## The command line

The installed app includes `folio`, the command-line tool: merge, split, compress, ocr, encrypt, watermark and run-action. Run `folio --help` for the details. It runs on Folio's own executable, so it needs nothing else installed. Add its folder to your `PATH`:

| System | Folder |
| --- | --- |
| Windows | `%LOCALAPPDATA%\Programs\Folio\resources\cli` (`folio.cmd`) |
| macOS | `/Applications/Folio.app/Contents/Resources/cli`. You can also symlink `folio` from there into `/usr/local/bin`; the launcher follows links. |
| Linux (deb) | `/opt/Folio/resources/cli` |

The portable Windows build and the AppImage keep the launcher inside themselves, where it can't be reached.

## Where Folio keeps things

Settings, recent files and their thumbnails, saved signatures, stamps, Digital IDs, Actions, added OCR languages and the log live in:

| System | Folder |
| --- | --- |
| Windows | `%APPDATA%\folio` |
| macOS | `~/Library/Application Support/folio` |
| Linux | `~/.config/folio` |

The log is `logs/folio.log` in that folder (**Help > Reveal Logs**). Nothing is ever sent anywhere: Folio has no accounts, no telemetry and no network use of its own.

## Licences

Folio is free software under the **GNU Affero General Public License v3 or later**, as MuPDF, its PDF engine, requires. Each package carries `LICENSE` and `THIRD-PARTY-NOTICES.txt` (every bundled library, font and OCR model, with its licence) in its `resources/licenses` folder (`Contents/Resources/licenses` on macOS). Electron's and Chromium's licences are beside the app.
