<p align="center"><img src="build/icons/128x128.png" width="96" height="96" alt=""></p>

# PaperTidy

**A free, private PDF editor for Windows.** Read, comment, organize, fill in, sign, redact, scan to text, compress and convert PDFs, all on your own computer.

- **No account, no subscription, no watermark.**
- **Works offline.** PaperTidy doesn't upload your files, and has no tracking or ads. It uses the internet only when you ask it to: opening a web link, or turning a web page into a PDF.
- **Open source**, under the GNU AGPL.

[See what it looks like](https://abishekbalaji.github.io/papertidy/)

## Download

Get the latest version from the [Releases page](../../releases/latest). It needs Windows 10 or 11 (64-bit).

- **Installer** (`PaperTidy-Setup-….exe`): for most people.
- **Portable** (`PaperTidy-…-portable.exe`): one file that runs without installing.

PaperTidy isn't signed with a paid certificate yet, so Windows warns you the first time. [How to install it, and how to check your download](docs/INSTALL.md).

## What it does

| | |
| --- | --- |
| **Read** | Tabs, side-by-side view, search, bookmarks, dark mode, full-screen presenting |
| **Comment** | Highlight, underline, notes and replies, text boxes, pen, shapes, stamps |
| **Edit** | Fix a line of text, add text and pictures, links, watermarks, headers, page numbers |
| **Organize** | Merge, split, reorder, rotate, crop, resize, extract |
| **Forms and signing** | Fill in forms or create them, sign by drawing, typing or with a picture, sign with a digital ID and check signatures |
| **Protect** | Passwords (AES-256), redaction that really removes what's underneath, removing hidden information |
| **Scans** | Makes scanned pages searchable (OCR) in English, French, German, Italian, Spanish, Portuguese and Dutch, with more languages to add |
| **Convert** | To Word, pictures, text, Markdown and HTML; from pictures, web pages and Office files (Office files need [LibreOffice](https://www.libreoffice.org)) |
| **Compare** | Two versions, by their words or by how they look |
| **Repeat jobs** | Save steps as an Action and run them on a folder, or use the `papertidy` command |

## Good to know

- **Editing existing text** works a line at a time. When the original font can't be used, PaperTidy says so and uses the closest one.
- **Word export** keeps the text, tables and columns, not the exact layout.
- **Not supported:** forms made only with XFA, and scripts inside PDFs, which PaperTidy never runs.
- **Your original file** changes only when you choose Save, and a `.bak` copy is kept by default.
- **Redacting something important?** Open the finished file and check it before you share it.

## Security

PaperTidy opens files from strangers, so it's built to distrust them. See [SECURITY.md](SECURITY.md) for what it does, what it can't promise, and how to report a problem privately.

## Build it yourself

You need [Node.js](https://nodejs.org) 24 and [pnpm](https://pnpm.io) 11.

```bash
pnpm install
pnpm fixtures    # makes the test PDFs
pnpm dev         # runs the app
pnpm check       # types, lint, formatting and tests
pnpm build:win   # the installer and portable app, in release/
```

[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) explains how it works, and [CONTRIBUTING.md](CONTRIBUTING.md) how to help. The code also builds for macOS and Linux, but those versions are untested and not offered for download yet.

## Licence

PaperTidy is free software under the [GNU Affero General Public License, version 3 or later](LICENSE), and comes with no warranty. It's built on [MuPDF](https://mupdf.com), [Electron](https://www.electronjs.org), [Tesseract.js](https://github.com/naptha/tesseract.js) and other open-source projects; the installed app includes all their licences.

PaperTidy isn't connected with Adobe, Artifex or Microsoft.
