# Installing PaperTidy

## Windows (10 and 11, 64-bit)

Get PaperTidy only from this project's [Releases page](../../../releases/latest). It isn't signed with a paid certificate yet, so Windows can't show who made it and warns you the first time. That warning is normal for a new, unsigned app; [checking your download](#check-your-download) tells you it's the file this project published.

- **Installer:** `PaperTidy-Setup-<version>.exe`.
  1. Run it. If Windows says *"Windows protected your PC"*, choose **More info**, then **Run anyway**.
  2. It installs for you alone, by default in `%LOCALAPPDATA%\Programs\PaperTidy`, and adds PaperTidy to **Open with** for PDFs.
  3. To make PaperTidy the default, use **Edit > Preferences > Make PaperTidy the Default PDF App…**, which opens Settings at PaperTidy.
  4. Uninstall from **Settings > Apps > Installed apps**.
- **Portable:** `PaperTidy-<version>-portable.exe` runs without installing (Windows asks the same way). It unpacks itself to a temporary folder each time it starts.
  - Its settings are kept in the same place as the installed app's.
  - It isn't registered for PDFs, and its command-line launcher isn't usable. Use the installer for those.

### Check your download

Each release lists a SHA-256 checksum for every file, in `SHA256SUMS.txt`. In PowerShell, in the folder you downloaded to:

```powershell
Get-FileHash .\PaperTidy-Setup-*.exe
```

The long code it shows must be the one listed for that file (capital letters don't matter). If it isn't, delete the file and download it again.

### If you used Folio

PaperTidy was called Folio before its first release. The first time it starts, it copies Folio's settings, recent files, saved signatures and digital IDs. Folio stays installed: uninstall it from **Settings > Apps > Installed apps** once you've seen that everything came along.

## The command line

The installed app includes `papertidy`, the command-line tool: merge, split, compress, ocr, encrypt, watermark and run-action. Run `papertidy --help` for the details. It runs on PaperTidy's own executable, so it needs nothing else installed. Add its folder to your `PATH`:

| System | Folder |
| --- | --- |
| Windows | `%LOCALAPPDATA%\Programs\PaperTidy\resources\cli` (`papertidy.cmd`) |
| macOS | `/Applications/PaperTidy.app/Contents/Resources/cli`. You can also symlink `papertidy` from there into `/usr/local/bin`; the launcher follows links. |
| Linux (deb) | `/opt/PaperTidy/resources/cli` |

The portable Windows build and the AppImage keep the launcher inside themselves, where it can't be reached.

## Where PaperTidy keeps things

Settings, recent files and their thumbnails, saved signatures, stamps, Digital IDs, Actions, added OCR languages and the log live in:

| System | Folder |
| --- | --- |
| Windows | `%APPDATA%\papertidy` |
| macOS | `~/Library/Application Support/papertidy` |
| Linux | `~/.config/papertidy` |

The log is `logs/papertidy.log` in that folder (**Help > Reveal Logs**). Nothing is ever sent anywhere: PaperTidy has no accounts, no telemetry and no network use of its own.

## Licences

PaperTidy is free software under the **GNU Affero General Public License v3 or later**, as MuPDF, its PDF engine, requires. Each package carries `LICENSE` and `THIRD-PARTY-NOTICES.txt` (every bundled library, font and OCR model, with its licence) in its `resources/licenses` folder (`Contents/Resources/licenses` on macOS). Electron's and Chromium's licences are beside the app.

## macOS and Linux (not released)

The code builds for both, but nobody has tested those versions, so there are no downloads. If you build one yourself:

### macOS (12 Monterey or later)

1. Use `PaperTidy-<version>-mac-arm64.dmg` for Apple silicon (M1 and later) and `PaperTidy-<version>-mac-x64.dmg` for Intel Macs.
2. Open the dmg and drag **PaperTidy** to **Applications**.
3. The first time, macOS refuses an unsigned app. Either:
   - **Control-click** (or right-click) PaperTidy in Applications, choose **Open**, then **Open** again. On macOS 15 Sequoia and later that's not enough: after the first refusal, go to **System Settings > Privacy & Security** and choose **Open Anyway** next to PaperTidy.
   - or, in Terminal: `xattr -dr com.apple.quarantine /Applications/PaperTidy.app`
4. To make PaperTidy the default for PDFs: in Finder, select a PDF, choose **File > Get Info**, pick **PaperTidy** under **Open with**, then **Change All…**.

### Linux (x64)

- **AppImage:** `PaperTidy-<version>-linux-x86_64.AppImage`.
  1. Run `chmod +x PaperTidy-*.AppImage`, then `./PaperTidy-*.AppImage`.
  2. It needs FUSE 2. On Ubuntu 24.04 that's `sudo apt install libfuse2t64`; on older Ubuntu and Debian, `libfuse2`.
  3. An AppImage isn't added to your menus or registered for PDFs unless your desktop integrates it (for example with AppImageLauncher).
- **Debian or Ubuntu package:** `sudo apt install ./PaperTidy-<version>-linux-amd64.deb`.
  - It installs to `/opt/PaperTidy`, adds PaperTidy to your menus and registers it for PDFs (`papertidy.desktop`).
  - **Preferences > Make PaperTidy the Default PDF App** runs `xdg-mime default papertidy.desktop application/pdf`.
  - Remove it with `sudo apt remove papertidy`.
