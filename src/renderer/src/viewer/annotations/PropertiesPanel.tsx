import { useEffect, useState } from 'react'
import { X } from 'lucide-react'
import type { AnnotColor, AnnotInfo, AnnotProps } from '@shared/engine-types'
import { typeName } from '@shared/annotations/annot-names'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import type { CommandBus } from '../../state/commands'
import type { RenderService } from '../render-service'
import { pageVersion, useViews } from '../view-store'
import { annotSelection, loadAnnotations, useAnnotSelection } from './annotation-store'
import { FREE_TEXT_FONTS } from './FreeTextEditor'
import { PALETTE } from './tool-store'

const FILLABLE = new Set(['Square', 'Circle', 'Polygon', 'FreeText'])
const STROKED = new Set(['Square', 'Circle', 'Line', 'PolyLine', 'Polygon', 'Ink', 'FreeText'])
const DASHABLE = new Set(['Square', 'Circle', 'Line', 'PolyLine', 'Polygon'])
const ENDINGS = ['None', 'OpenArrow', 'ClosedArrow', 'Circle', 'Square', 'Diamond', 'Butt', 'Slash']
const WIDTHS = [0.5, 1, 2, 3, 4, 6, 8]
const SIZES = [8, 10, 12, 14, 18, 24, 36, 48]
const when = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })

const toCss = (c: AnnotColor): string =>
  c.length >= 3
    ? `rgb(${Math.round((c[0] ?? 0) * 255)} ${Math.round((c[1] ?? 0) * 255)} ${Math.round((c[2] ?? 0) * 255)})`
    : c.length === 1
      ? `rgb(${Math.round((c[0] ?? 0) * 255)} ${Math.round((c[0] ?? 0) * 255)} ${Math.round((c[0] ?? 0) * 255)})`
      : 'transparent'
const toHex = (c: AnnotColor): string => {
  const rgb = c.length >= 3 ? c.slice(0, 3) : c.length === 1 ? [c[0] ?? 0, c[0] ?? 0, c[0] ?? 0] : [0, 0, 0]
  return `#${rgb
    .map((v) =>
      Math.round(v * 255)
        .toString(16)
        .padStart(2, '0')
    )
    .join('')}`
}
const fromHex = (hex: string): AnnotColor =>
  [1, 3, 5].map((i) => Math.round((parseInt(hex.slice(i, i + 2), 16) / 255) * 1e4) / 1e4)
const same = (a: AnnotColor, b: AnnotColor): boolean =>
  a.length === b.length && a.every((v, i) => Math.abs(v - (b[i] ?? -1)) < 1e-3)

/**
 * The selected annotations' properties (M4): colour, fill, opacity, line
 * width and style, line endings, font, author and text. Shows what applies
 * to all of them; each change is one undo step (sliders on release).
 */
export function PropertiesPanel({
  docId,
  render,
  commands
}: {
  docId: string
  render: RenderService
  commands: CommandBus
}): React.JSX.Element | null {
  const sel = useAnnotSelection()
  const view = useViews((s) => s.views[docId])
  const [annots, setAnnots] = useState<readonly AnnotInfo[]>([])
  const version = view && sel.docId === docId ? pageVersion(view, sel.page) : -1
  useEffect(() => {
    if (sel.docId !== docId || version < 0) return
    let live = true
    void loadAnnotations(render, docId, sel.page, version).then((list) => {
      if (live) setAnnots(list)
    })
    return () => {
      live = false
    }
  }, [render, docId, sel.docId, sel.page, version])

  const chosen = sel.docId === docId ? annots.filter((a) => sel.ids.includes(a.id)) : []
  const first = chosen[0]
  if (!first)
    return (
      <aside
        data-testid="properties-panel"
        aria-label="Annotation properties"
        className="flex w-64 shrink-0 flex-col border-l bg-background p-3 text-sm text-muted-foreground"
      >
        Select an annotation to see its properties. The tools' colours and sizes are in the Comment toolbar.
      </aside>
    )
  const editable = chosen.every((a) => a.editable)
  const all = (set: ReadonlySet<string>): boolean => chosen.every((a) => set.has(a.type))
  const apply = (props: AnnotProps): void => {
    void commands.run(docId, {
      kind: 'setAnnotationProps',
      page: sel.page,
      ids: chosen.map((a) => a.id),
      props
    })
  }
  const isText = all(new Set(['FreeText']))

  return (
    <aside
      data-testid="properties-panel"
      aria-label="Annotation properties"
      className="flex w-64 shrink-0 flex-col gap-4 overflow-y-auto border-l bg-background p-3 text-sm"
    >
      <div className="flex items-center justify-between">
        <div className="font-medium">
          {chosen.length === 1 ? typeName(first.type) : `${chosen.length} annotations`}
        </div>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Close properties"
          onClick={() => {
            annotSelection.clear()
          }}
        >
          <X />
        </Button>
      </div>
      {!editable && (
        <p className="text-xs text-muted-foreground">
          {chosen.some((a) => a.locked)
            ? 'Locked: can’t be changed.'
            : 'PaperTidy can show this annotation but not edit it.'}
        </p>
      )}
      {editable && (
        <>
          {!isText && first.type !== 'Stamp' && (
            <Section label="Colour">
              <Swatches
                testid="prop-color"
                value={first.color}
                onPick={(color) => {
                  apply({ color })
                }}
              />
            </Section>
          )}
          {all(FILLABLE) && (
            <Section label={isText ? 'Background' : 'Fill'}>
              <Swatches
                testid="prop-fill"
                allowNone
                value={isText ? first.color : first.interiorColor}
                onPick={(c) => {
                  apply(isText ? { color: c } : { interiorColor: c })
                }}
              />
            </Section>
          )}
          {isText && (
            <Section label="Text">
              <div className="flex gap-2">
                <select
                  aria-label="Font"
                  data-testid="prop-font"
                  className="h-8 flex-1 rounded border bg-background px-1 text-xs"
                  value={first.font?.name ?? 'Helv'}
                  onChange={(e) => {
                    apply({ font: { name: e.target.value } })
                  }}
                >
                  {FREE_TEXT_FONTS.map((f) => (
                    <option key={f.pdf} value={f.pdf}>
                      {f.label}
                    </option>
                  ))}
                </select>
                <select
                  aria-label="Font size"
                  data-testid="prop-size"
                  className="h-8 w-20 rounded border bg-background px-1 text-xs"
                  value={Math.round(first.font?.size ?? 12)}
                  onChange={(e) => {
                    apply({ font: { size: Number(e.target.value) } })
                  }}
                >
                  {[...new Set([...SIZES, Math.round(first.font?.size ?? 12)])]
                    .sort((a, b) => a - b)
                    .map((s) => (
                      <option key={s} value={s}>
                        {s} pt
                      </option>
                    ))}
                </select>
              </div>
              <Swatches
                testid="prop-text-color"
                value={first.font?.color ?? [0]}
                onPick={(color) => {
                  apply({ font: { color } })
                }}
              />
            </Section>
          )}
          {all(STROKED) && (
            <Section label={isText ? 'Border' : 'Line'}>
              <div className="flex flex-wrap gap-1">
                {(isText ? [0, ...WIDTHS] : WIDTHS).map((w) => (
                  <button
                    key={w}
                    type="button"
                    data-testid={`prop-width-${w}`}
                    aria-pressed={Math.abs(first.borderWidth - w) < 0.01}
                    className={cn(
                      'h-7 min-w-8 rounded border px-1 text-xs',
                      Math.abs(first.borderWidth - w) < 0.01 && 'bg-accent'
                    )}
                    onClick={() => {
                      apply({ borderWidth: w })
                    }}
                  >
                    {w === 0 ? 'None' : `${w} pt`}
                  </button>
                ))}
              </div>
              {all(DASHABLE) && (
                <div className="flex gap-1">
                  {(['Solid', 'Dashed'] as const).map((s) => (
                    <button
                      key={s}
                      type="button"
                      data-testid={`prop-style-${s.toLowerCase()}`}
                      aria-pressed={first.borderStyle === s}
                      className={cn(
                        'h-7 flex-1 rounded border text-xs',
                        first.borderStyle === s && 'bg-accent'
                      )}
                      onClick={() => {
                        apply({ borderStyle: s })
                      }}
                    >
                      {s}
                    </button>
                  ))}
                </div>
              )}
            </Section>
          )}
          {all(new Set(['Line'])) && (
            <Section label="Line ends">
              <div className="flex gap-2">
                {(['start', 'end'] as const).map((which) => (
                  <select
                    key={which}
                    aria-label={which === 'start' ? 'Start' : 'End'}
                    data-testid={`prop-ending-${which}`}
                    className="h-8 flex-1 rounded border bg-background px-1 text-xs"
                    value={first.lineEndings?.[which] ?? 'None'}
                    onChange={(e) => {
                      apply({
                        lineEndings: {
                          start: which === 'start' ? e.target.value : (first.lineEndings?.start ?? 'None'),
                          end: which === 'end' ? e.target.value : (first.lineEndings?.end ?? 'None')
                        }
                      })
                    }}
                  >
                    {ENDINGS.map((n) => (
                      <option key={n} value={n}>
                        {n.replace(/([a-z])([A-Z])/g, '$1 $2')}
                      </option>
                    ))}
                  </select>
                ))}
              </div>
            </Section>
          )}
          <Section label="Opacity">
            <OpacitySlider
              key={`${first.id}|${first.opacity}`}
              value={first.opacity}
              onCommit={(opacity) => {
                apply({ opacity })
              }}
            />
          </Section>
          <Section label="Author">
            <CommitInput
              key={`${first.id}|${first.author}`}
              testid="prop-author"
              value={first.author}
              onCommit={(author) => {
                apply({ author })
              }}
            />
          </Section>
          {chosen.length === 1 && (
            <Section label="Text">
              <CommitInput
                key={`${first.id}|${first.contents}`}
                testid="prop-contents"
                multiline
                value={first.contents}
                onCommit={(contents) => {
                  void commands.run(docId, {
                    kind: 'setAnnotationContents',
                    page: first.page,
                    id: first.id,
                    contents
                  })
                }}
              />
            </Section>
          )}
        </>
      )}
      {chosen.length === 1 && (
        <dl className="grid grid-cols-[auto_1fr] gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
          {first.created !== null && (
            <>
              <dt>Created</dt>
              <dd>{when.format(first.created)}</dd>
            </>
          )}
          {first.modified !== null && (
            <>
              <dt>Modified</dt>
              <dd>{when.format(first.modified)}</dd>
            </>
          )}
        </dl>
      )}
    </aside>
  )
}

function Section({ label, children }: { label: string; children: React.ReactNode }): React.JSX.Element {
  return (
    <section className="flex flex-col gap-1.5">
      <h3 className="text-xs font-medium text-muted-foreground">{label}</h3>
      {children}
    </section>
  )
}

function Swatches({
  value,
  onPick,
  allowNone = false,
  testid
}: {
  value: AnnotColor
  onPick: (c: AnnotColor) => void
  allowNone?: boolean
  testid: string
}): React.JSX.Element {
  const options = [...(allowNone ? [{ name: 'None', color: [] as AnnotColor }] : []), ...PALETTE]
  return (
    <div className="flex flex-wrap items-center gap-1" role="radiogroup">
      {options.map((p) => (
        <button
          key={p.name}
          type="button"
          role="radio"
          aria-checked={same(p.color, value)}
          aria-label={p.name}
          title={p.name}
          data-testid={`${testid}-${p.name.toLowerCase()}`}
          className={cn(
            'size-5 rounded-full border border-black/20',
            p.color.length === 0 &&
              'bg-[linear-gradient(45deg,transparent_45%,red_45%,red_55%,transparent_55%)]',
            same(p.color, value) && 'ring-2 ring-ring ring-offset-1 ring-offset-background'
          )}
          style={p.color.length ? { background: toCss(p.color) } : undefined}
          onClick={() => {
            onPick(p.color)
          }}
        />
      ))}
      <input
        type="color"
        aria-label="Other colour"
        data-testid={`${testid}-custom`}
        className="size-6 cursor-pointer rounded border bg-transparent p-0"
        value={toHex(value)}
        onChange={(e) => {
          onPick(fromHex(e.target.value))
        }}
      />
    </div>
  )
}

function OpacitySlider({
  value,
  onCommit
}: {
  value: number
  onCommit: (v: number) => void
}): React.JSX.Element {
  const [v, setV] = useState(Math.round(value * 100))
  const commit = (): void => {
    if (Math.abs(v / 100 - value) > 0.001) onCommit(v / 100)
  }
  return (
    <div className="flex items-center gap-2">
      <input
        type="range"
        min={10}
        max={100}
        step={5}
        aria-label="Opacity"
        data-testid="prop-opacity"
        className="flex-1"
        value={v}
        onChange={(e) => {
          setV(Number(e.target.value))
        }}
        onPointerUp={commit}
        onKeyUp={commit}
      />
      <span className="w-10 text-right text-xs tabular-nums">{v}%</span>
    </div>
  )
}

function CommitInput({
  value,
  onCommit,
  multiline = false,
  testid
}: {
  value: string
  onCommit: (v: string) => void
  multiline?: boolean
  testid: string
}): React.JSX.Element {
  const [v, setV] = useState(value)
  const commit = (): void => {
    if (v !== value) onCommit(v)
  }
  const cls = 'rounded border bg-background px-2 py-1 text-sm outline-none focus:ring-2 focus:ring-ring'
  return multiline ? (
    <textarea
      data-testid={testid}
      className={cn(cls, 'min-h-16 resize-y')}
      value={v}
      onChange={(e) => {
        setV(e.target.value)
      }}
      onBlur={commit}
    />
  ) : (
    <input
      data-testid={testid}
      className={cls}
      value={v}
      maxLength={100}
      onChange={(e) => {
        setV(e.target.value)
      }}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') commit()
      }}
    />
  )
}
