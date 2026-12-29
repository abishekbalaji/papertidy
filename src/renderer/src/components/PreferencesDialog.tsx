import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { UI_SCALES, type Settings } from '@shared/ipc'
import type { SignatureLibrary } from '@shared/signing/signatures'
import { DigitalIdsSection } from '@/viewer/certsign/DigitalIds'
import { useOcrLanguages } from '@/ocr/OcrDialog'
import { BUNDLED_LANGUAGES, MAX_OCR_LANGUAGES } from '@shared/text/ocr'

const INTERVALS = [5, 15, 30, 60, 120, 300, 600] as const

/** M21: the render cache's sizes offered (M1's budget; 512 MB to start). */
const CACHE_SIZES_MB = [256, 512, 1024, 2048, 4096] as const

const intervalLabel = (s: number): string =>
  s < 60 ? `Every ${s} seconds` : s === 60 ? 'Every minute' : `Every ${s / 60} minutes`

/** Edit > Preferences… (M4): the settings that have no other place in the UI. */
export function PreferencesDialog({
  settings,
  onClose
}: {
  settings: Settings
  onClose: () => void
}): React.JSX.Element {
  const [author, setAuthor] = useState(settings.annotationAuthor)
  const [keepBackup, setKeepBackup] = useState(settings.keepBackupOnSave)
  const [interval, setRecoveryInterval] = useState(settings.recoveryIntervalSec)
  const [encrypt, setEncrypt] = useState(settings.encryptSignatures)
  const [flatten, setFlatten] = useState(settings.flattenSignaturesOnSave)
  const [library, setLibrary] = useState<SignatureLibrary | null>(null)
  const [ocrLangs, setOcrLangs] = useState<readonly string[]>(settings.ocrLanguages)
  const [uiScale, setUiScale] = useState(settings.uiScale)
  const [cacheMB, setCacheMB] = useState(settings.renderCacheMB)
  const [defaultApp, setDefaultApp] = useState<{ ok: boolean; message: string } | null>(null)
  useEffect(() => {
    let live = true
    void window.papertidy.signatures.list().then((l) => {
      if (live) setLibrary(l)
    })
    return () => {
      live = false
    }
  }, [])

  const save = async (): Promise<void> => {
    await window.papertidy.settings.update({
      annotationAuthor: author,
      keepBackupOnSave: keepBackup,
      recoveryIntervalSec: interval,
      encryptSignatures: encrypt,
      flattenSignaturesOnSave: flatten,
      ocrLanguages: ocrLangs,
      uiScale,
      renderCacheMB: cacheMB
    })
    onClose()
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <DialogContent data-testid="preferences-dialog" className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Preferences</DialogTitle>
          <DialogDescription>These apply to every document.</DialogDescription>
        </DialogHeader>
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault()
            void save()
          }}
        >
          <div className="flex items-center gap-2">
            <Label htmlFor="pref-ui-size">Size of menus, panels and text</Label>
            <select
              id="pref-ui-size"
              data-testid="pref-ui-size"
              className="h-8 rounded-md border bg-background px-2 text-sm"
              value={uiScale}
              onChange={(e) => {
                setUiScale(Number(e.target.value))
              }}
            >
              {UI_SCALES.map((v) => (
                <option key={v} value={v}>
                  {Math.round(v * 100)} %
                </option>
              ))}
            </select>
            <span className="text-xs text-muted-foreground">Pages keep their zoom.</span>
          </div>
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center gap-2">
              <Label htmlFor="pref-cache">Memory for drawn pages</Label>
              <select
                id="pref-cache"
                data-testid="pref-cache"
                className="h-8 rounded-md border bg-background px-2 text-sm"
                value={cacheMB}
                onChange={(e) => {
                  setCacheMB(Number(e.target.value))
                }}
              >
                {[...new Set([...CACHE_SIZES_MB, cacheMB])]
                  .sort((a, b) => a - b)
                  .map((mb) => (
                    <option key={mb} value={mb}>
                      {mb >= 1024 ? `${mb / 1024} GB` : `${mb} MB`}
                    </option>
                  ))}
              </select>
            </div>
            <p className="text-xs text-muted-foreground">
              More keeps more pages ready to show, for quicker scrolling back and forth; less leaves more
              memory for other programs. Shared by all open documents.
            </p>
          </div>
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                data-testid="pref-default-app"
                onClick={() => void window.papertidy.app.makeDefault().then(setDefaultApp)}
              >
                Make PaperTidy the Default PDF App…
              </Button>
            </div>
            {defaultApp && (
              <p
                role="status"
                data-testid="pref-default-app-result"
                className={
                  defaultApp.ok
                    ? 'text-xs text-muted-foreground'
                    : 'text-xs text-amber-700 dark:text-amber-400'
                }
              >
                {defaultApp.message}
              </p>
            )}
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="pref-author">Author name for comments and markup</Label>
            <Input
              id="pref-author"
              data-testid="pref-author"
              value={author}
              maxLength={100}
              onChange={(e) => {
                setAuthor(e.target.value)
              }}
            />
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              data-testid="pref-backup"
              checked={keepBackup}
              onChange={(e) => {
                setKeepBackup(e.target.checked)
              }}
            />
            Keep a backup (.bak) of the previous version when saving
          </label>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="pref-recovery">Save recovery copies of unsaved changes</Label>
            <select
              id="pref-recovery"
              data-testid="pref-recovery"
              className="h-9 rounded-md border bg-background px-2 text-sm"
              value={interval}
              onChange={(e) => {
                setRecoveryInterval(Number(e.target.value))
              }}
            >
              {INTERVALS.map((s) => (
                <option key={s} value={s}>
                  {intervalLabel(s)}
                </option>
              ))}
            </select>
          </div>
          <fieldset className="flex flex-col gap-1.5" data-testid="pref-signatures">
            <legend className="mb-1.5 text-sm font-medium">Signatures</legend>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                data-testid="pref-flatten-signatures"
                checked={flatten}
                onChange={(e) => {
                  setFlatten(e.target.checked)
                }}
              />
              Flatten signatures when saving (they can’t be moved or removed in the saved file)
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                data-testid="pref-encrypt-signatures"
                checked={encrypt && library?.encryptionAvailable !== false}
                disabled={library?.encryptionAvailable === false}
                onChange={(e) => {
                  setEncrypt(e.target.checked)
                }}
              />
              Encrypt my saved signatures with the system keychain
            </label>
            {library?.encryptionAvailable === false && (
              <p className="text-xs text-muted-foreground" data-testid="pref-signatures-plain">
                This system has no keychain PaperTidy can use, so saved signatures are stored unencrypted in
                PaperTidy’s settings folder.
              </p>
            )}
            {library?.locked && (
              <div
                className="flex items-center gap-2 text-xs text-destructive"
                data-testid="pref-signatures-locked"
              >
                <span>Your saved signatures were encrypted with a keychain this system can’t open.</span>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    void window.papertidy.signatures
                      .clear()
                      .then(() => window.papertidy.signatures.list())
                      .then(setLibrary)
                  }}
                >
                  Delete them
                </Button>
              </div>
            )}
          </fieldset>
          <OcrSection
            chosen={ocrLangs}
            onChange={(langs) => {
              setOcrLangs(langs)
            }}
          />
          <DigitalIdsSection />
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" data-testid="pref-save" disabled={ocrLangs.length === 0}>
              Save
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

const megabytes = (n: number): string => `${(n / (1024 * 1024)).toFixed(1)} MB`

/** Preferences > Text recognition (M11): default languages, and languages added from .traineddata files. */
function OcrSection({
  chosen,
  onChange
}: {
  chosen: readonly string[]
  onChange: (langs: readonly string[]) => void
}): React.JSX.Element {
  const [languages, reload] = useOcrLanguages()
  const [sizes, setSizes] = useState<ReadonlyMap<string, number>>(new Map())
  const [problem, setProblem] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    void window.papertidy.ocr
      .listModels()
      .catch(() => [])
      .then((list) => {
        if (live) setSizes(new Map(list.map((m) => [m.code, m.size])))
      })
    return () => {
      live = false
    }
  }, [languages])
  const imported = (languages ?? []).filter((l) => !BUNDLED_LANGUAGES.some((b) => b.code === l.code))
  const add = async (): Promise<void> => {
    setProblem(null)
    try {
      const m = await window.papertidy.ocr.importModel()
      if (m) reload()
    } catch (err) {
      // Main's message comes wrapped by IPC ("Error invoking remote method …: Error: <message>").
      const text = err instanceof Error ? err.message : String(err)
      setProblem(text.replace(/^.*Error: /, ''))
    }
  }
  return (
    <fieldset className="flex flex-col gap-1.5" data-testid="pref-ocr">
      <legend className="mb-1.5 text-sm font-medium">Text recognition (OCR)</legend>
      <p className="text-xs text-muted-foreground">Languages Recognize Text starts with:</p>
      <div className="grid grid-cols-3 gap-1">
        {(languages ?? BUNDLED_LANGUAGES).map((l) => (
          <label key={l.code} className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              data-testid={`pref-ocr-lang-${l.code}`}
              checked={chosen.includes(l.code)}
              disabled={!chosen.includes(l.code) && chosen.length >= MAX_OCR_LANGUAGES}
              onChange={(e) => {
                onChange(e.target.checked ? [...chosen, l.code] : chosen.filter((c) => c !== l.code))
              }}
            />
            {l.name}
          </label>
        ))}
      </div>
      {chosen.length === 0 && (
        <p className="text-xs text-destructive" data-testid="pref-ocr-none">
          Choose at least one language.
        </p>
      )}
      {imported.length > 0 && (
        <ul className="flex flex-col gap-1 text-sm" data-testid="pref-ocr-imported">
          {imported.map((l) => (
            <li key={l.code} className="flex items-center gap-2">
              <span className="font-mono">{l.code}</span>
              <span className="text-xs text-muted-foreground">
                {sizes.has(l.code) ? megabytes(sizes.get(l.code) ?? 0) : ''}
              </span>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                data-testid={`pref-ocr-remove-${l.code}`}
                onClick={() => {
                  void window.papertidy.ocr.removeModel(l.code).then(() => {
                    onChange(chosen.filter((c) => c !== l.code))
                    reload()
                  })
                }}
              >
                Remove
              </Button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex items-center gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          data-testid="pref-ocr-add"
          onClick={() => void add()}
        >
          Add Language…
        </Button>
        <span className="text-xs text-muted-foreground">
          A Tesseract “.traineddata” file, e.g. from the tessdata_best collection.
        </span>
      </div>
      {problem && (
        <p className="text-xs text-destructive" data-testid="pref-ocr-problem">
          {problem}
        </p>
      )}
    </fieldset>
  )
}
