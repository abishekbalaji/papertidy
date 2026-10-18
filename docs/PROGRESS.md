# Folio Progress

Update this file at the end of every module, and before any break in the middle of a module.

## Now

- **Current module:** none. The pre-M0 review is done and the plan is waiting for owner go-ahead.
- **Next action:** module 0
- **Blockers / open questions:** owner decisions on the proposed entries in DECISIONS.md and the roadmap changes from the review.

## Environment

| Item                  | Value      | Checked    |
| --------------------- | ---------- | ---------- |
| OS (dev)              | Windows 11 | 2026-10-18 |
| Node                  | 24.8.0     | 2026-10-18 |
| pnpm                  | 11.5.2     | 2026-10-18 |
| mupdf (npm latest)    | 1.28.1     | 2026-10-18 |
| Electron (npm latest) | 44.9.0     | 2026-10-18 |

## Module status

Statuses: `todo` · `planning` · `in progress` · `done` · `deferred` · `cut`

| Module                    | Status | Notes |
| ------------------------- | ------ | ----- |
| M0 Foundation             | todo   |       |
| M1 Viewer                 | todo   |       |
| M2 Text, search, copy     | todo   |       |
| M3 Editing core           | todo   |       |
| M4 Annotations            | todo   |       |
| M5 Page organizer         | todo   |       |
| M6 Forms                  | todo   |       |
| M7 Fill & Sign            | todo   |       |
| M8 Add/edit content       | todo   |       |
| M9 Digital signatures     | todo   |       |
| M10 Redaction & sanitize  | todo   |       |
| M11 OCR                   | todo   |       |
| M12 Optimize              | todo   |       |
| M13 Security & properties | todo   |       |
| M14 Convert               | todo   |       |
| M15 Compare               | todo   |       |
| M16 Document structure    | todo   |       |
| M17 Print                 | todo   |       |
| M18 Batch & CLI           | todo   |       |
| M19 UX polish             | todo   |       |
| M20 Packaging             | todo   |       |
| X1 Edit text in place     | todo   |       |
| X2 PDF to DOCX            | todo   |       |

## Spike results (M0)

Record pass or fail, the numbers, and the commit. Details go in DECISIONS.md.

| ID  | Spike                                       | Result | Evidence |
| --- | ------------------------------------------- | ------ | -------- |
| S1  | WASM in a Worker, dev and packaged          |        |          |
| S2  | HiDPI render speed                          |        |          |
| S3  | Annotation appearance streams               |        |          |
| S4  | Redaction apply                             |        |          |
| S5  | Incremental save                            |        |          |
| S6  | Encryption                                  |        |          |
| S7  | Coordinate spaces                           |        |          |
| S8  | Memory ceiling and worker crash containment |        |          |
| S9  | Journal undo/redo                           |        |          |
| S10 | Responsive, cancellable search              |        |          |

## Module log

Add a section per module when it finishes (or pauses), using this template:

```
### Mx: <name> (<status>, <date>)
**Built:** what works, with the key files
**Evidence:** acceptance criterion → test name or manual step
**Known gaps:** what's missing or imperfect, and why
**Follow-ups:** work pushed to a later module (name the module)
**Interop check:** Acrobat ☐  Preview ☐  Chrome ☐ (owner)
```

### Pre-M0 review (done, 2026-10-18)

**Built:** the kit was copied into the repo. The capability audit is in DECISIONS.md (D-003), and the spike list is above.
**Follow-ups:** owner to decide on the proposed roadmap changes before M0 planning.
