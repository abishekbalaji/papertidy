import { useEffect, useRef, useState } from 'react'
import type { ViewRotation } from '@shared/engine-types'
import { missingInPlace } from '@shared/text/font-match'
import { pageToPixel } from '@shared/geometry'
import { FIRST_BASELINE, LINE_HEIGHT } from '@shared/text/text-layout'
import { cn } from '@/lib/utils'
import type { CommandBus } from '../../state/commands'
import type { RenderService } from '../render-service'
import { closestFont, commitLine, editsInPlace, replacementFont } from './actions'
import { contentEdit, type LineEditing } from './content-store'
import { rgbCss, textCss } from './text-css'

type View = { pageBounds: readonly [number, number, number, number]; scale: number; rotation: ViewRotation }

const STYLE_NAMES = (bold: boolean, italic: boolean): string =>
  bold && italic ? ' Bold Italic' : bold ? ' Bold' : italic ? ' Italic' : ''

/**
 * Edit Text (X1, D-045): one line of the page's own text, typed over
 * itself, with what will happen: "Edits in place" (its own font) or
 * "Replaced" (the closest font PaperTidy has, and why). Enter or leaving it
 * writes it; Esc drops the change.
 */
export function TextLineEditor({
  e,
  view,
  render,
  commands
}: {
  e: LineEditing
  view: View
  render: RenderService
  commands: CommandBus
}): React.JSX.Element {
  const ref = useRef<HTMLInputElement>(null)
  const busy = useRef(false)
  useEffect(() => {
    ref.current?.focus()
    ref.current?.select()
  }, [])
  const { info } = e
  const inPlace = editsInPlace(info, e.text)
  const match = closestFont(info, e.text)
  // Which font a replacement really gets: the first that can show the text (asked of the engine).
  const [usable, setUsable] = useState<{ text: string; family: string | null } | null>(null)
  useEffect(() => {
    if (inPlace) return
    let live = true
    const t = setTimeout(() => {
      void replacementFont(render, e.docId, info, e.text).then((f) => {
        if (live) setUsable({ text: e.text, family: f ? f.match.family.name : null })
      })
    }, 150)
    return () => {
      live = false
      clearTimeout(t)
    }
  }, [inPlace, render, e.docId, info, e.text])
  const checked = usable?.text === e.text ? usable : null
  const none = !inPlace && checked !== null && checked.family === null
  const missing = info.inPlace ? missingInPlace(info.inPlace.chars, e.text) : []
  const reason =
    info.reason ?? (missing.length > 0 ? `Its font can’t show ${missing.slice(0, 6).join(' ')}` : '')
  const scale = view.scale
  // Typed along the line's own baseline (on screen: page rotation and the view's turn included).
  const [ox, oy] = pageToPixel(info.origin, view)
  const [dx, dy] = pageToPixel([info.origin[0] + info.dir[0], info.origin[1] + info.dir[1]], view)
  const angle = (Math.atan2(dy - oy, dx - ox) * 180) / Math.PI
  const ascent = FIRST_BASELINE * info.size * scale
  const family = checked?.family ?? match?.family.name ?? 'Helvetica'
  const css = textCss(
    {
      family,
      bold: info.font.bold,
      italic: info.font.italic,
      size: info.size,
      color: info.color,
      align: 'left'
    },
    match?.font ?? { kind: 'standard', name: 'Helvetica' }
  )
  const finish = async (save: boolean): Promise<void> => {
    if (busy.current) return
    busy.current = true
    // This line's latest text (another line may be open by now).
    const current = contentEdit.get().line
    const now = current?.info === e.info ? current : e
    const done = !save || (await commitLine(render, commands, now))
    // Another line may have been opened meanwhile (clicking it is what ended this one): leave it open.
    if (done && contentEdit.get().line?.info === e.info) {
      contentEdit.editLine(null)
      // Opened from the keyboard: back to its line in the page's line group.
      if (e.returnTo) contentEdit.focusLine(e.returnTo)
    } else if (!done) ref.current?.focus()
    busy.current = false
  }
  const [bx0, by0] = pageToPixel([info.bbox[0], info.bbox[1]], view)
  const [bx1, by1] = pageToPixel([info.bbox[2], info.bbox[3]], view)
  return (
    <>
      <div
        data-content-edit
        data-testid="line-verdict"
        data-verdict={inPlace ? 'in-place' : none ? 'none' : 'replace'}
        role="status"
        className={cn(
          'pointer-events-none absolute z-40 max-w-96 rounded px-1.5 py-0.5 text-[11px] leading-tight shadow',
          inPlace
            ? 'bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-100'
            : none
              ? 'bg-red-100 text-red-950 dark:bg-red-950 dark:text-red-100'
              : 'bg-amber-100 text-amber-950 dark:bg-amber-950 dark:text-amber-100'
        )}
        style={{ left: Math.min(bx0, bx1), top: Math.min(by0, by1) - 4, transform: 'translateY(-100%)' }}
      >
        {inPlace ? (
          <>
            <span className="font-medium">Edits in place</span>, in {info.font.name}{' '}
            {Math.round(info.size * 10) / 10} pt
          </>
        ) : none ? (
          <>
            <span className="font-medium">No font PaperTidy has can show this text</span>
            {reason && <span className="block opacity-80">{reason}</span>}
          </>
        ) : (
          <>
            <span className="font-medium">
              Replaced: closest font {family}
              {STYLE_NAMES(info.font.bold, info.font.italic)}
            </span>
            {reason && <span className="block opacity-80">{reason}</span>}
          </>
        )}
      </div>
      <input
        ref={ref}
        data-content-edit
        data-testid="line-editor"
        aria-label={`Edit text: ${info.text}`}
        spellCheck={false}
        className="pointer-events-auto absolute z-30 bg-white p-0 outline-2 outline-sky-500"
        style={{
          left: ox,
          top: oy - ascent,
          width: Math.max(40, Math.abs(bx1 - bx0) + 4 * info.size * scale),
          height: LINE_HEIGHT * info.size * scale,
          transform: angle ? `rotate(${angle}deg)` : undefined,
          transformOrigin: `0 ${ascent}px`,
          ...css,
          fontSize: info.size * scale,
          lineHeight: LINE_HEIGHT,
          color: rgbCss(info.color)
        }}
        value={e.text}
        onChange={(ev) => {
          contentEdit.editLine({ ...e, text: ev.target.value })
        }}
        onPointerDown={(ev) => {
          ev.stopPropagation()
        }}
        onBlur={() => void finish(true)}
        onKeyDown={(ev) => {
          ev.stopPropagation()
          if (ev.key === 'Escape') {
            ev.preventDefault()
            void finish(false)
          } else if (ev.key === 'Enter') {
            ev.preventDefault()
            void finish(true)
          }
        }}
      />
    </>
  )
}
