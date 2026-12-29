import { useEffect, useRef, useState } from 'react'
import {
  pageTexts,
  SLOTS,
  slotCentre,
  type Margins,
  type PageTextSpec,
  type Slot
} from '@shared/document/decorations'
import { todayText } from '@shared/annotations/fill-marks'
import { parseRanges } from '@shared/pages/page-ranges'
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
import { rgbCss, textCss } from '../content/text-css'
import { useViews } from '../view-store'
import { viewerDebug } from '../viewer-debug'
import { addPageText, decorationDialog } from './decoration-actions'

const SLOT_LABELS: Readonly<Record<Slot, string>> = {
  headerLeft: 'Header, left',
  headerCenter: 'Header, centre',
  headerRight: 'Header, right',
  footerLeft: 'Footer, left',
  footerCenter: 'Footer, centre',
  footerRight: 'Footer, right'
}

const TOKENS: readonly { readonly token: string; readonly label: string }[] = [
  { token: '{page}', label: 'Page number' },
  { token: '{total}', label: 'Page count' },
  { token: '{date}', label: 'Date' },
  { token: '{filename}', label: 'File name' }
]

/** The Page Numbers preset: "Page 1 of 9" at the bottom centre. */
export const PAGE_NUMBERS: Readonly<Partial<Record<Slot, string>>> = {
  footerCenter: 'Page {page} of {total}'
}

/**
 * Document > Header & Footer (M8): text in six slots with tokens, its look,
 * the margins, which pages and the first page number. Page Numbers opens it
 * with a preset. Running it again replaces PaperTidy's earlier ones.
 */
export function HeaderFooterDialog({
  docId,
  fileName,
  preset,
  host,
  docs,
  commands
}: {
  docId: string
  fileName: string
  preset: 'headerFooter' | 'pageNumbers'
  host: EngineHost
  docs: DocumentController
  commands: CommandBus
}): React.JSX.Element {
  const system = useFontFamilies((s) => s.system)
  const pageCount = useViews((s) => s.views[docId]?.sizes.length ?? 1)
  const previewPage = viewerDebug(docId)?.page ?? 0
  const pageSize = useViews((s) => s.views[docId]?.sizes[previewPage]) ?? { width: 612, height: 792 }
  const [slots, setSlots] = useState<Partial<Record<Slot, string>>>(
    preset === 'pageNumbers' ? PAGE_NUMBERS : {}
  )
  const [style, setStyle] = useState<TextStyle>({
    family: 'Helvetica',
    bold: false,
    italic: false,
    size: 10,
    color: [0, 0, 0],
    align: 'left'
  })
  const [margins, setMargins] = useState<Margins>({ top: 36, bottom: 36, left: 54, right: 54 })
  const [range, setRange] = useState('')
  const [start, setStart] = useState('1')
  const [replace, setReplace] = useState(true)
  const last = useRef<Slot>('footerCenter')
  const inputs = useRef<Partial<Record<Slot, HTMLInputElement | null>>>({})
  useEffect(() => {
    void loadSystemFonts()
  }, [])

  const pages = parseRanges(range, pageCount)
  const startNumber = Number(start)
  const date = todayText()
  const spec = (): PageTextSpec | null =>
    pages.ok && Number.isInteger(startNumber)
      ? {
          slots,
          look: { font: styleFont(style), size: style.size, color: style.color },
          margins,
          pages: range.trim() === '' ? null : pages.value,
          startNumber,
          replace,
          fileName,
          date
        }
      : null
  const current = spec()
  const hasText = SLOTS.some((s) => (slots[s] ?? '').trim() !== '')

  /** Puts a token where the cursor is in the last slot typed in. */
  const insert = (token: string): void => {
    const slot = last.current
    const el = inputs.current[slot]
    const value = slots[slot] ?? ''
    const at = el?.selectionStart ?? value.length
    const end = el?.selectionEnd ?? at
    setSlots({ ...slots, [slot]: value.slice(0, at) + token + value.slice(end) })
    requestAnimationFrame(() => {
      el?.focus()
      el?.setSelectionRange(at + token.length, at + token.length)
    })
  }

  const save = async (): Promise<void> => {
    if (!current || !hasText) return
    decorationDialog.close()
    await addPageText(
      host,
      docs,
      commands,
      docId,
      'HeaderFooter',
      current,
      preset === 'pageNumbers' ? 'Add Page Numbers' : 'Add Header & Footer'
    )
  }

  // The preview: the first chosen page, its texts in their slots.
  const font = textCss(style, styleFont(style))
  const firstPage = current ? (current.pages?.[0] ?? 0) : 0
  const preview = current ? pageTexts(current, pageCount).get(firstPage) : undefined
  const measure = (t: string): number => {
    const ctx = document.createElement('canvas').getContext('2d')
    if (!ctx) return t.length * style.size * 0.5
    ctx.font = `${font.fontStyle} ${String(font.fontWeight)} ${String(style.size)}px ${font.fontFamily}`
    return ctx.measureText(t).width
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) decorationDialog.close()
      }}
    >
      <DialogContent data-testid="header-footer-dialog" className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>
            {preset === 'pageNumbers' ? 'Add page numbers' : 'Add a header and footer'}
          </DialogTitle>
          <DialogDescription>PaperTidy can take them out again or replace them later.</DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-[1fr_200px] gap-6 text-sm">
          <div className="flex flex-col gap-3">
            <div className="grid grid-cols-3 gap-2">
              {SLOTS.map((s) => (
                <Input
                  key={s}
                  ref={(el) => {
                    inputs.current[s] = el
                  }}
                  aria-label={SLOT_LABELS[s]}
                  placeholder={SLOT_LABELS[s]}
                  data-testid={`hf-${s}`}
                  value={slots[s] ?? ''}
                  onFocus={() => {
                    last.current = s
                  }}
                  onChange={(e) => {
                    setSlots({ ...slots, [s]: e.target.value })
                  }}
                />
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-1">
              <span className="text-xs text-muted-foreground">Insert:</span>
              {TOKENS.map((t) => (
                <Button
                  key={t.token}
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-7 text-xs"
                  data-testid={`hf-token-${t.token.slice(1, -1)}`}
                  onMouseDown={(e) => {
                    e.preventDefault()
                  }}
                  onClick={() => {
                    insert(t.token)
                  }}
                >
                  {t.label}
                </Button>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="Font"
                data-testid="hf-font"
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
              <label className="flex items-center gap-1 text-xs">
                <input
                  type="checkbox"
                  checked={style.bold}
                  onChange={(e) => {
                    setStyle({ ...style, bold: e.target.checked })
                  }}
                />
                Bold
              </label>
              <Input
                aria-label="Size"
                data-testid="hf-size"
                inputMode="numeric"
                className="h-8 w-14"
                value={style.size}
                onChange={(e) => {
                  const v = Number(e.target.value)
                  if (Number.isFinite(v) && v > 0 && v <= 72) setStyle({ ...style, size: v })
                }}
              />
              <span className="text-xs text-muted-foreground">pt</span>
            </div>
            <div className="grid grid-cols-4 gap-2">
              {(['top', 'bottom', 'left', 'right'] as const).map((k) => (
                <label key={k} className="flex flex-col gap-1 text-xs">
                  Margin {k}
                  <Input
                    inputMode="numeric"
                    className="h-8"
                    data-testid={`hf-margin-${k}`}
                    value={margins[k]}
                    onChange={(e) => {
                      const v = Number(e.target.value)
                      if (Number.isFinite(v) && v >= 0 && v <= 300) setMargins({ ...margins, [k]: v })
                    }}
                  />
                </label>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Label htmlFor="hf-pages">Pages</Label>
              <Input
                id="hf-pages"
                data-testid="hf-pages"
                placeholder="All"
                className="h-8 w-32"
                value={range}
                onChange={(e) => {
                  setRange(e.target.value)
                }}
              />
              <Label htmlFor="hf-start">First number</Label>
              <Input
                id="hf-start"
                data-testid="hf-start"
                inputMode="numeric"
                className="h-8 w-16"
                value={start}
                onChange={(e) => {
                  setStart(e.target.value)
                }}
              />
              {!pages.ok && <span className="text-xs text-destructive">{pages.message}</span>}
            </div>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={replace}
                onChange={(e) => {
                  setReplace(e.target.checked)
                }}
              />
              Replace PaperTidy’s earlier headers and footers
            </label>
          </div>
          <div className="flex flex-col items-center gap-1">
            <svg
              data-testid="hf-preview"
              viewBox={`0 0 ${pageSize.width} ${pageSize.height}`}
              className="w-full rounded border bg-white shadow-sm"
              aria-label="Preview"
            >
              {[...(preview ?? new Map<Slot, string>())].map(([slot, text]) => {
                const w = measure(text)
                const h = 1.2 * style.size
                const [cx, cy] = slotCentre(pageSize, slot, w, h, margins)
                return (
                  <text
                    key={slot}
                    x={cx}
                    y={cy}
                    textAnchor="middle"
                    dominantBaseline="central"
                    fontSize={style.size}
                    fontFamily={font.fontFamily}
                    fontWeight={font.fontWeight}
                    fill={rgbCss(style.color)}
                  >
                    {text}
                  </text>
                )
              })}
            </svg>
            <span className="text-xs text-muted-foreground">Page {firstPage + 1}</span>
          </div>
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
          <Button data-testid="hf-save" disabled={!current || !hasText} onClick={() => void save()}>
            Add
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
