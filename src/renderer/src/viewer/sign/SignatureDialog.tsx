import { useEffect, useMemo, useRef, useState } from 'react'
import { ImagePlus, Eraser } from 'lucide-react'
import { toast } from 'sonner'
import type { AnnotColor } from '@shared/engine-types'
import type { Pt } from '@shared/annotations/annot-geometry'
import { smoothStroke } from '@shared/annotations/ink'
import type { RgbaImage } from '@shared/signing/remove-white'
import {
  strokesPayload,
  type SignatureEntry,
  type SignatureKind,
  type SignaturePayload,
  type SignatureSource
} from '@shared/signing/signatures'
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
import { cn } from '@/lib/utils'
import { annotationAuthor } from '../../state/settings'
import { fontFamily, loadSignatureFonts, SIGNATURE_FONTS, type SignatureFontId } from './fonts'
import { cleanSignature, decodeImage, toPng } from './image-import'
import { signatureLibrary } from './signature-library'
import { colourCss } from './SignaturePreview'
import { typedSignature } from './typed'

const INKS: readonly { readonly name: string; readonly color: AnnotColor }[] = [
  { name: 'Black', color: [0, 0, 0] },
  { name: 'Blue', color: [0.1, 0.2, 0.6] }
]

/** The drawing pad, in CSS px; strokes are kept at half a point per pixel. */
const PAD_W = 480
const PAD_H = 160
const PT_PER_PX = 0.5
const PEN_PX = 3

type Tab = SignatureSource

/**
 * Making a signature or initials (M7): draw it (smoothed), type it in one of
 * three handwriting fonts, or take a picture of it (the paper is made
 * transparent). Saved to the library; `onCreated` gets the new entry.
 */
export function SignatureDialog({
  kind,
  onClose,
  onCreated
}: {
  kind: SignatureKind
  onClose: () => void
  onCreated: (entry: SignatureEntry) => void
}): React.JSX.Element {
  const [tab, setTab] = useState<Tab>('draw')
  const [ink, setInk] = useState<AnnotColor>(INKS[0]?.color ?? [0, 0, 0])
  const [strokes, setStrokes] = useState<readonly Pt[][]>([])
  const [text, setText] = useState(() => {
    const name = annotationAuthor()
    return kind === 'initials'
      ? name
          .split(/\s+/)
          .filter(Boolean)
          .map((w) => w[0]?.toUpperCase() ?? '')
          .join('')
      : name
  })
  const [font, setFont] = useState<SignatureFontId>('dancing')
  const [picture, setPicture] = useState<RgbaImage | null>(null)
  const [threshold, setThreshold] = useState(24)
  const [busy, setBusy] = useState(false)
  const cleaned = useMemo(() => (picture ? cleanSignature(picture, threshold) : null), [picture, threshold])
  const what = kind === 'initials' ? 'initials' : 'signature'

  const ready =
    (tab === 'draw' && strokes.length > 0) ||
    (tab === 'type' && text.trim() !== '') ||
    (tab === 'image' && cleaned !== null)

  const payload = async (): Promise<SignaturePayload | null> => {
    if (tab === 'draw') return strokesPayload(strokes, PT_PER_PX, PEN_PX * PT_PER_PX, ink)
    if (tab === 'type') {
      const pic = await typedSignature(text.trim(), font, colourCss(ink))
      return { type: 'image', width: pic.width, height: pic.height, png: pic.png }
    }
    if (!cleaned) return null
    return { type: 'image', width: cleaned.width, height: cleaned.height, png: await toPng(cleaned) }
  }

  const save = async (): Promise<void> => {
    setBusy(true)
    try {
      const p = await payload()
      if (!p) return
      const entry = await signatureLibrary.add(kind, tab, p)
      onCreated(entry)
      onClose()
    } catch (e) {
      toast.error(`Couldn’t save the ${what}`, { description: e instanceof Error ? e.message : undefined })
    } finally {
      setBusy(false)
    }
  }

  const pick = async (): Promise<void> => {
    const r = await window.papertidy.signatures.pickImage()
    if (!r) return
    if (!r.ok) {
      toast.error('Couldn’t use that picture', { description: r.message })
      return
    }
    try {
      setPicture(await decodeImage(r.bytes))
    } catch {
      toast.error('Couldn’t use that picture', { description: 'The image is damaged or not supported.' })
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <DialogContent data-testid="signature-dialog" className="sm:max-w-[560px]">
        <DialogHeader>
          <DialogTitle>{kind === 'initials' ? 'Add initials' : 'Add a signature'}</DialogTitle>
          <DialogDescription>
            Saved on this computer for next time. Place it on the page as a picture of your {what}.
          </DialogDescription>
        </DialogHeader>
        <div role="tablist" aria-label="How to make it" className="flex gap-1 border-b">
          {(
            [
              ['draw', 'Draw'],
              ['type', 'Type'],
              ['image', 'Image']
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              data-testid={`sig-tab-${id}`}
              className={cn(
                '-mb-px border-b-2 px-3 py-1.5 text-sm',
                tab === id ? 'border-primary font-medium' : 'border-transparent text-muted-foreground'
              )}
              onClick={() => {
                setTab(id)
              }}
            >
              {label}
            </button>
          ))}
        </div>
        {tab === 'draw' && <DrawPad strokes={strokes} onChange={setStrokes} ink={ink} />}
        {tab === 'type' && <TypePane text={text} onText={setText} font={font} onFont={setFont} ink={ink} />}
        {tab === 'image' && (
          <div className="flex flex-col gap-3">
            <div className="flex items-center gap-2">
              <Button variant="outline" size="sm" data-testid="sig-image-pick" onClick={() => void pick()}>
                <ImagePlus /> Choose a picture…
              </Button>
              <span className="text-xs text-muted-foreground">
                A photo or scan of your {what} on white paper.
              </span>
            </div>
            {picture && <ImageResult image={cleaned} />}
            {picture && (
              <label className="flex items-center gap-2 text-sm">
                <span className="shrink-0">Background removal</span>
                <input
                  type="range"
                  data-testid="sig-threshold"
                  min={4}
                  max={160}
                  value={threshold}
                  className="w-full"
                  onChange={(e) => {
                    setThreshold(Number(e.target.value))
                  }}
                />
              </label>
            )}
          </div>
        )}
        <DialogFooter className="items-center sm:justify-between">
          {tab !== 'image' ? (
            <div className="flex items-center gap-1" role="radiogroup" aria-label="Ink">
              {INKS.map((c) => {
                const on = c.color.every((v, i) => Math.abs(v - (ink[i] ?? -1)) < 1e-3)
                return (
                  <button
                    key={c.name}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    aria-label={c.name}
                    title={c.name}
                    data-testid={`sig-ink-${c.name.toLowerCase()}`}
                    className={cn(
                      'size-5 rounded-full border border-black/20',
                      on && 'ring-2 ring-ring ring-offset-1 ring-offset-background'
                    )}
                    style={{ background: colourCss(c.color) }}
                    onClick={() => {
                      setInk(c.color)
                    }}
                  />
                )
              })}
            </div>
          ) : (
            <span />
          )}
          <div className="flex gap-2">
            <Button variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button data-testid="sig-save" disabled={!ready || busy} onClick={() => void save()}>
              Save
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** Draw with the mouse, a pen or a finger; each stroke is smoothed when it ends. */
function DrawPad({
  strokes,
  onChange,
  ink
}: {
  strokes: readonly Pt[][]
  onChange: (s: readonly Pt[][]) => void
  ink: AnnotColor
}): React.JSX.Element {
  const ref = useRef<HTMLCanvasElement>(null)
  const current = useRef<Pt[] | null>(null)

  const paint = (extra: Pt[] | null): void => {
    const canvas = ref.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx) return
    const dpr = window.devicePixelRatio || 1
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, PAD_W, PAD_H)
    ctx.strokeStyle = colourCss(ink)
    ctx.lineWidth = PEN_PX
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    for (const s of extra ? [...strokes, extra] : strokes) {
      const [first, ...rest] = s
      if (!first) continue
      ctx.beginPath()
      ctx.moveTo(first[0], first[1])
      // A dot (a single click) is a short line, so it shows.
      if (rest.length === 0) ctx.lineTo(first[0] + 0.1, first[1])
      for (const p of rest) ctx.lineTo(p[0], p[1])
      ctx.stroke()
    }
  }

  useEffect(() => {
    const canvas = ref.current
    if (!canvas) return
    const dpr = window.devicePixelRatio || 1
    canvas.width = PAD_W * dpr
    canvas.height = PAD_H * dpr
  }, [])
  useEffect(() => {
    paint(null)
  })

  const at = (e: React.PointerEvent | PointerEvent): Pt => {
    const r = ref.current?.getBoundingClientRect()
    return [
      Math.max(0, Math.min(PAD_W, e.clientX - (r?.left ?? 0))),
      Math.max(0, Math.min(PAD_H, e.clientY - (r?.top ?? 0)))
    ]
  }

  return (
    <div className="flex flex-col gap-2">
      <div
        className="relative self-center rounded-md border bg-white"
        style={{ width: PAD_W, height: PAD_H }}
      >
        <div className="pointer-events-none absolute inset-x-6 top-[72%] border-b border-dashed border-neutral-300" />
        {strokes.length === 0 && (
          <span className="pointer-events-none absolute inset-0 grid place-items-center text-sm text-neutral-400">
            Sign here
          </span>
        )}
        <canvas
          ref={ref}
          data-testid="sig-pad"
          aria-label="Drawing pad"
          className="absolute inset-0 cursor-crosshair touch-none"
          style={{ width: PAD_W, height: PAD_H }}
          onPointerDown={(e) => {
            if (e.button !== 0) return
            e.currentTarget.setPointerCapture(e.pointerId)
            current.current = [at(e)]
            paint(current.current)
          }}
          onPointerMove={(e) => {
            const s = current.current
            if (!s) return
            const samples = e.nativeEvent.getCoalescedEvents()
            for (const c of samples.length > 0 ? samples : [e.nativeEvent]) s.push(at(c))
            paint(s)
          }}
          onPointerUp={() => {
            const s = current.current
            current.current = null
            if (!s) return
            onChange([...strokes, smoothStroke(s, 1, 0.3)])
          }}
          onPointerCancel={() => {
            current.current = null
            paint(null)
          }}
        />
      </div>
      <div className="flex justify-end">
        <Button
          variant="ghost"
          size="sm"
          data-testid="sig-clear"
          disabled={strokes.length === 0}
          onClick={() => {
            onChange([])
          }}
        >
          <Eraser /> Clear
        </Button>
      </div>
    </div>
  )
}

function TypePane({
  text,
  onText,
  font,
  onFont,
  ink
}: {
  text: string
  onText: (t: string) => void
  font: SignatureFontId
  onFont: (f: SignatureFontId) => void
  ink: AnnotColor
}): React.JSX.Element {
  const [, setLoaded] = useState(false)
  useEffect(() => {
    void loadSignatureFonts().then(() => {
      setLoaded(true)
    })
  }, [])
  return (
    <div className="flex flex-col gap-3">
      <Input
        data-testid="sig-type-input"
        aria-label="Your name"
        placeholder="Your name"
        maxLength={60}
        value={text}
        onChange={(e) => {
          onText(e.target.value)
        }}
      />
      <div role="radiogroup" aria-label="Style" className="flex flex-col gap-1">
        {SIGNATURE_FONTS.map((f) => (
          <button
            key={f.id}
            type="button"
            role="radio"
            aria-checked={font === f.id}
            aria-label={f.label}
            data-testid={`sig-font-${f.id}`}
            className={cn(
              'h-16 truncate rounded-md border bg-white px-4 text-left text-4xl',
              font === f.id ? 'border-primary ring-2 ring-ring' : 'border-border'
            )}
            style={{ fontFamily: `"${fontFamily(f.id)}", cursive`, color: colourCss(ink) }}
            onClick={() => {
              onFont(f.id)
            }}
          >
            {text.trim() || f.label}
          </button>
        ))}
      </div>
    </div>
  )
}

/** The cleaned picture on a checkerboard, so the transparent paper shows as such. */
function ImageResult({ image }: { image: RgbaImage | null }): React.JSX.Element {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const canvas = ref.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx || !image) return
    canvas.width = image.width
    canvas.height = image.height
    ctx.putImageData(new ImageData(new Uint8ClampedArray(image.data), image.width, image.height), 0, 0)
  }, [image])
  if (!image)
    return (
      <p className="text-sm text-muted-foreground" data-testid="sig-image-empty">
        No ink found in the picture. Move the slider left to keep more.
      </p>
    )
  return (
    <div
      className="grid h-40 place-items-center rounded-md border bg-[repeating-conic-gradient(#e5e5e5_0_25%,#fff_0_50%)] bg-[length:16px_16px] p-2"
      data-testid="sig-image-preview"
    >
      <canvas ref={ref} className="max-h-36 max-w-full object-contain" />
    </div>
  )
}
