import { useEffect, useRef, useState } from 'react'
import { create } from 'zustand'
import type { AnnotInfo } from '@shared/engine-types'
import type { CommandBus } from '../../state/commands'

/** The free-text box being typed into (M4), if any. */
export const useFreeTextEdit = create<{ readonly docId: string | null; readonly id: number }>(() => ({
  docId: null,
  id: -1
}))

export function editFreeText(docId: string | null, id = -1): void {
  useFreeTextEdit.setState({ docId, id })
}

/** PDF base-14 font names Folio offers, and the CSS family that looks like each. */
export const FREE_TEXT_FONTS: readonly {
  readonly pdf: string
  readonly label: string
  readonly css: string
}[] = [
  { pdf: 'Helv', label: 'Helvetica', css: 'Helvetica, Arial, sans-serif' },
  { pdf: 'TiRo', label: 'Times', css: '"Times New Roman", Times, serif' },
  { pdf: 'Cour', label: 'Courier', css: '"Courier New", Courier, monospace' }
]

const css = (c: readonly number[]): string =>
  c.length === 0
    ? 'transparent'
    : c.length === 1
      ? `rgb(${Math.round((c[0] ?? 0) * 255)} ${Math.round((c[0] ?? 0) * 255)} ${Math.round((c[0] ?? 0) * 255)})`
      : `rgb(${Math.round((c[0] ?? 0) * 255)} ${Math.round((c[1] ?? 0) * 255)} ${Math.round((c[2] ?? 0) * 255)})`

/**
 * Typing into a free-text box, in place: a text area over the box in the
 * box's font, size and colours. Leaving it (or Ctrl+Enter) saves the text as
 * one undo step; Esc drops the changes.
 */
export function FreeTextEditor({
  docId,
  annot,
  at,
  scale,
  commands
}: {
  docId: string
  annot: AnnotInfo
  /** Pixel box of the annotation on the page. */
  at: readonly [number, number, number, number]
  /** CSS px per page unit. */
  scale: number
  commands: CommandBus
}): React.JSX.Element {
  const [text, setText] = useState(annot.contents)
  const ref = useRef<HTMLTextAreaElement>(null)
  const done = useRef(false)
  useEffect(() => {
    ref.current?.focus()
    ref.current?.select()
  }, [])
  const font = FREE_TEXT_FONTS.find((f) => f.pdf === annot.font?.name) ?? FREE_TEXT_FONTS[0]

  const finish = (save: boolean): void => {
    if (done.current) return
    done.current = true
    editFreeText(null)
    if (save && text !== annot.contents)
      void commands.run(docId, {
        kind: 'setAnnotationContents',
        page: annot.page,
        id: annot.id,
        contents: text
      })
  }

  return (
    <textarea
      ref={ref}
      data-testid="free-text-editor"
      data-popup
      aria-label="Text box"
      className="absolute z-30 resize-none overflow-hidden p-0 leading-[1.15] outline-2 outline-sky-500"
      style={{
        left: at[0],
        top: at[1],
        width: at[2] - at[0],
        height: at[3] - at[1],
        fontFamily: font?.css,
        fontSize: (annot.font?.size ?? 12) * scale,
        color: css(annot.font?.color ?? [0]),
        // The page bitmap still shows the old text underneath: cover it.
        background: annot.color.length > 0 ? css(annot.color) : 'white',
        padding: `${2 * scale}px ${2 * scale}px`
      }}
      value={text}
      onChange={(e) => {
        setText(e.target.value)
      }}
      onPointerDown={(e) => {
        e.stopPropagation()
      }}
      onBlur={() => {
        finish(true)
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault()
          e.stopPropagation()
          finish(false)
        } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
          e.preventDefault()
          finish(true)
        }
      }}
    />
  )
}
