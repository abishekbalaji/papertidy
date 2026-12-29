# How PaperTidy is built

PaperTidy is an [Electron](https://www.electronjs.org) app written in TypeScript. [MuPDF](https://mupdf.com), compiled to WebAssembly, does all the PDF work: reading, drawing, changing and saving.

This page is the map. The reasons behind each choice are in [DECISIONS.md](DECISIONS.md), by number (D-004 and so on).

## The parts

```
 main process                 window (sandboxed)             workers (sandboxed)
┌─────────────────────┐      ┌──────────────────────┐      ┌─────────────────────┐
│ src/main            │ IPC  │ src/renderer         │Comlink│ src/engine          │
│ files, menus, print,│◄────►│ React screens,       │◄────►│ MuPDF: open, draw,  │
│ settings, signing   │      │ undo, page cache     │      │ search, edit, save  │
└─────────────────────┘      └──────────────────────┘      └─────────────────────┘
          src/preload: the only bridge between them    src/shared: types and pure code
```

- The **window** can't touch files or the system. It asks main, over a small typed list of calls (`src/shared/ipc.ts`), and main checks every argument.
- The **engine** runs in Web Workers, so PDF work never freezes the window, and a crash there loses one tab's view, not the app.

## Folders

| Folder | What's in it |
| --- | --- |
| `src/main` | `app` (startup, log, links to the system), `files` (safe saving, watching), `ipc` (what the window may ask, by area), `menu` (one file per menu), `security`, `services` (print, Office, fonts, signing), `stores` (settings, recent files, signatures) |
| `src/engine` | `engine.ts` (what a worker offers), `edit.ts` (every undoable change), then one folder per subject: `annotations`, `content`, `forms`, `pages`, `redaction`, `signing`, `text` and others. `core` loads and guards MuPDF. |
| `src/renderer/src` | `App.tsx`, `components` (tabs, welcome screen, dialogs used everywhere), `state` (documents, undo, saving), `engine-host` (starts workers and routes calls), `viewer` (one folder per feature) |
| `src/shared` | Types and code with no dependencies on the others, by subject |
| `src/cli` | The `papertidy` command: the same engine in plain Node |
| `tests` | `unit`, `engine` (real PDFs, in Node), `e2e` (the running app), `spikes` (experiments that prove how a library behaves), `support`, `fixtures` |
| `scripts` | Making the test PDFs, the icon, the licence notices and the packages |

## Three things to follow through the code

**Opening a page.** Main reads the file and hands its bytes to the window → `EngineHost` gives them to a worker → the viewer asks for the pages on screen, most urgent first (`viewer/core`) → the worker returns finished pictures, kept in one cache with a memory limit.

**Changing something.** Every change goes through one place, the `CommandBus` (`state/commands.ts`). Small changes are MuPDF journal steps, which MuPDF can undo. Big ones (redaction, OCR, compression) keep a full copy first and put it back to undo.

**Saving.** The worker returns the whole file → main writes it beside the original under a temporary name, makes sure it's on the disk, and then swaps it in. A failure at any point leaves the original as it was.

## Rules the code keeps

The code and the decisions cite these by number.

1. **The original file changes only on Save**, by writing a new file beside it and swapping it in.
2. **What's saved is standard PDF** that other apps can open.
3. **Library calls are checked against the installed version**, not remembered: MuPDF.js changes between versions.
4. **Redaction removes the content**, and a test proves it.
5. **PDF work never blocks the window.** Anything that takes a while shows progress and can be cancelled.
6. **Damaged or hostile files show a message**; they don't crash the app or its other tabs.
7. **The app never uses the network** unless the user asks for something that needs it.
8. **The window is locked down:** sandboxed, without access to Node, under a strict content policy. Scripts inside PDFs never run.
9. **TypeScript is strict.** An `any` needs a comment saying why.
10. **Dependencies are few**, with their reason and licence in [DECISIONS.md](DECISIONS.md), and must be compatible with the AGPL.

## MuPDF's surprises

MuPDF.js has a few traps, such as errors that leak memory and calls that quietly do nothing. They're listed under D-003 and D-047 in [DECISIONS.md](DECISIONS.md). Read them before using a call that's new to the project.
