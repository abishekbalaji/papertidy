import { useEffect, useState } from 'react'
import { ArrowDown, ArrowUp, FilePlus2, X } from 'lucide-react'
import { batesNumber, SLOTS, type PageTextSpec, type Slot } from '@shared/document/decorations'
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
import type { EngineHost } from '../../engine-host/engine-host'
import type { CommandBus } from '../../state/commands'
import type { DocumentController } from '../../state/documents'
import { styleFont, type TextStyle } from '../content/content-store'
import { BUILT_IN_FAMILIES, loadSystemFonts, useFontFamilies } from '../content/font-source'
import { runBates, type BatesFile } from './bates-actions'
import { decorationDialog } from './decoration-actions'

const SLOT_LABELS: Readonly<Record<Slot, string>> = {
  headerLeft: 'Top left',
  headerCenter: 'Top centre',
  headerRight: 'Top right',
  footerLeft: 'Bottom left',
  footerCenter: 'Bottom centre',
  footerRight: 'Bottom right'
}

/**
 * Document > Bates Numbering (M8): a prefix, a number of so many digits and
 * a suffix on every page, counting on across a set of files. This document
 * alone is numbered in place; a set is written as numbered copies.
 */
export function BatesDialog({
  docId,
  fileName,
  host,
  docs,
  commands
}: {
  docId: string
  fileName: string
  host: EngineHost
  docs: DocumentController
  commands: CommandBus
}): React.JSX.Element {
  const system = useFontFamilies((s) => s.system)
  const [files, setFiles] = useState<readonly BatesFile[]>([{ kind: 'current' }])
  const [prefix, setPrefix] = useState('')
  const [suffix, setSuffix] = useState('')
  const [start, setStart] = useState('1')
  const [digits, setDigits] = useState('6')
  const [slot, setSlot] = useState<Slot>('footerRight')
  const [style, setStyle] = useState<TextStyle>({
    family: 'Helvetica',
    bold: true,
    italic: false,
    size: 9,
    color: [0, 0, 0],
    align: 'left'
  })
  useEffect(() => {
    void loadSystemFonts()
  }, [])

  const startN = Number(start)
  const digitsN = Number(digits)
  const valid =
    Number.isInteger(startN) && startN >= 0 && Number.isInteger(digitsN) && digitsN >= 1 && digitsN <= 15
  const sample = valid ? batesNumber({ prefix, suffix, start: startN, digits: digitsN }, startN) : '—'
  const onlyThis = files.length === 1 && files[0]?.kind === 'current'

  const add = async (): Promise<void> => {
    const picked = await window.papertidy.files.choosePdfs('Choose Files to Number', true)
    if (picked.length > 0)
      setFiles([...files, ...picked.map((handle) => ({ kind: 'file' as const, handle }))])
  }
  const move = (i: number, by: -1 | 1): void => {
    const next = [...files]
    const [f] = next.splice(i, 1)
    if (f) next.splice(i + by, 0, f)
    setFiles(next)
  }

  const save = async (): Promise<void> => {
    if (!valid || files.length === 0) return
    const spec: PageTextSpec = {
      slots: { [slot]: '{bates}' },
      look: { font: styleFont(style), size: style.size, color: style.color },
      margins: { top: 24, bottom: 24, left: 36, right: 36 },
      pages: null,
      startNumber: 1,
      replace: true,
      fileName,
      date: '',
      bates: { prefix, suffix, start: startN, digits: digitsN }
    }
    decorationDialog.close()
    await runBates(host, docs, commands, docId, files, spec)
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) decorationDialog.close()
      }}
    >
      <DialogContent data-testid="bates-dialog" className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Bates numbering</DialogTitle>
          <DialogDescription>
            {onlyThis
              ? 'Numbers every page of this document (Ctrl+Z undoes it).'
              : 'Numbers every page of these files in order, into copies in a folder you choose. The files themselves aren’t changed.'}
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-3 text-sm">
          <ol
            className="flex max-h-40 flex-col gap-1 overflow-y-auto rounded border p-1"
            data-testid="bates-files"
          >
            {files.map((f, i) => (
              <li
                key={f.kind === 'current' ? 'current' : f.handle.id}
                className="flex items-center gap-1 rounded px-1 hover:bg-muted"
              >
                <span className="flex-1 truncate">
                  {f.kind === 'current' ? `${fileName} (this document)` : f.handle.name}
                </span>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label="Earlier"
                  disabled={i === 0}
                  onClick={() => {
                    move(i, -1)
                  }}
                >
                  <ArrowUp />
                </Button>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label="Later"
                  disabled={i === files.length - 1}
                  onClick={() => {
                    move(i, 1)
                  }}
                >
                  <ArrowDown />
                </Button>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label="Take out"
                  disabled={files.length === 1}
                  onClick={() => {
                    setFiles(files.filter((_, k) => k !== i))
                  }}
                >
                  <X />
                </Button>
              </li>
            ))}
          </ol>
          <Button
            variant="outline"
            size="sm"
            className="self-start"
            data-testid="bates-add-files"
            onClick={() => void add()}
          >
            <FilePlus2 /> Add files…
          </Button>
          <div className="grid grid-cols-4 gap-2">
            <label className="flex flex-col gap-1">
              Prefix
              <Input
                data-testid="bates-prefix"
                className="h-8"
                value={prefix}
                onChange={(e) => {
                  setPrefix(e.target.value)
                }}
              />
            </label>
            <label className="flex flex-col gap-1">
              First number
              <Input
                data-testid="bates-start"
                className="h-8"
                inputMode="numeric"
                value={start}
                onChange={(e) => {
                  setStart(e.target.value)
                }}
              />
            </label>
            <label className="flex flex-col gap-1">
              Digits
              <Input
                data-testid="bates-digits"
                className="h-8"
                inputMode="numeric"
                value={digits}
                onChange={(e) => {
                  setDigits(e.target.value)
                }}
              />
            </label>
            <label className="flex flex-col gap-1">
              Suffix
              <Input
                data-testid="bates-suffix"
                className="h-8"
                value={suffix}
                onChange={(e) => {
                  setSuffix(e.target.value)
                }}
              />
            </label>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Label htmlFor="bates-slot">Where</Label>
            <select
              id="bates-slot"
              data-testid="bates-slot"
              className="h-8 rounded border bg-background px-1 text-xs"
              value={slot}
              onChange={(e) => {
                setSlot(e.target.value as Slot)
              }}
            >
              {SLOTS.map((s) => (
                <option key={s} value={s}>
                  {SLOT_LABELS[s]}
                </option>
              ))}
            </select>
            <select
              aria-label="Font"
              className="h-8 rounded border bg-background px-1 text-xs"
              value={style.family}
              onChange={(e) => {
                setStyle({ ...style, family: e.target.value })
              }}
            >
              {[...BUILT_IN_FAMILIES, ...(system ?? [])].map((f) => (
                <option key={`${f.source}:${f.name}`} value={f.name}>
                  {f.name}
                </option>
              ))}
            </select>
            <Input
              aria-label="Size"
              className="h-8 w-14"
              inputMode="numeric"
              value={style.size}
              onChange={(e) => {
                const v = Number(e.target.value)
                if (Number.isFinite(v) && v > 0 && v <= 48) setStyle({ ...style, size: v })
              }}
            />
            <span className="text-xs text-muted-foreground">pt</span>
          </div>
          <p className="text-xs text-muted-foreground">
            First page:{' '}
            <span className="font-mono text-foreground" data-testid="bates-sample">
              {sample}
            </span>
          </p>
        </div>
        <DialogFooter>
          <Button
            variant="outline"
            onClick={() => {
              decorationDialog.close()
            }}
          >
            Cancel
          </Button>
          <Button data-testid="bates-save" disabled={!valid} onClick={() => void save()}>
            {onlyThis ? 'Number pages' : 'Number into folder…'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
