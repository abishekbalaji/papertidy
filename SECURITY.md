# Security

## Reporting a problem

Please report security problems **privately**, not in a public issue: use [Report a vulnerability](../../security/advisories/new) in this repository's Security tab.

Say what happens, how to make it happen, and which version you have (**Help > About PaperTidy**). If a PDF causes it, attach that file only if it holds nothing private.

PaperTidy is made by one person in their spare time, so there's no guaranteed response time and no bounty. Only the latest version gets fixes.

## What PaperTidy does

- **Files stay on your computer.** There's no upload, account or tracking. A test records the app's network activity while it's used and fails if there is any.
- **PDFs are handled in a sandbox.** They're read by MuPDF compiled to WebAssembly, in a process without access to your files or system.
- **Scripts in PDFs never run.** Web links ask before opening, and only web and mail addresses open.
- **Attachments** open only if they're documents, pictures, audio or video, marked as downloaded so Windows and Office take their usual care. Programs, archives and web pages can only be saved.
- **Damaged and hostile files:** 1,500 damaged PDFs and a set of hand-made attacks are opened on every test run.
- **The installed app** ignores debugging switches, and won't run if its main code file was changed.
- **Redaction** removes the text, pictures and drawings underneath, then checks the result for the words you marked.
- **Saved signatures** are encrypted with your Windows account by default. **Digital IDs** are encrypted with their own passphrase.

## What it can't promise

- No software is free of security problems. PaperTidy hasn't been checked by an outside expert.
- Any program running under your Windows account can read what you can, your saved signatures included.
- Password protection is only as strong as the password. Limits on printing or copying rely on other PDF apps respecting them.
- **Checking a signature** is done offline: PaperTidy doesn't ask whether a certificate was cancelled.
- Office files are converted by LibreOffice, if you have it. Keep it up to date.
- The downloads aren't signed yet. Get them only from this repository's Releases page, and [check them](docs/INSTALL.md#check-your-download).
