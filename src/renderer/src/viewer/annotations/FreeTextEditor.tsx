import { useEffect, useRef, useState } from 'react'
import { create } from 'zustand'
import type { AnnotInfo } from '@shared/engine-types'
import { cn } from '@/lib/utils'
import type { CommandBus } from '../../state/commands'

/** The free-text box being typed into (M4), if any. */
export const useFreeTextEdit = create<{
  readonly docId: string | null
  readonly id: number
  /** Just placed (Fill & Sign text, M7): left empty, it is removed again. */
  readonly fresh: boolean
}>(() => ({
  docId: null,
  id: -1,
  fresh: false
}))

export function editFreeText(docId: string | null, id = -1, fresh = false): void {
  useFreeTextEdit.setState({ docId, id, fresh })
}

/** PDF base-14 font names PaperTidy offers, and the CSS family that looks like each. */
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
  const fresh = useRef(useFreeTextEdit.getState().fresh)
  // Typewriter text (Fill & Sign) has no box: the editor grows with the text, laid out as MuPDF draws it.
  const typewriter = annot.intent === 'FreeTextTypeWriter'
  const size = (annot.font?.size ?? 12) * scale
  useEffect(() => {
    ref.current?.focus()
    ref.current?.select()
  }, [])
  const font = FREE_TEXT_FONTS.find((f) => f.pdf === annot.font?.name) ?? FREE_TEXT_FONTS[0]

  const finish = (save: boolean): void => {
    if (done.current) return
    done.current = true
    editFreeText(null)
    if (fresh.current && (!save || text.trim() === '')) {
      void commands.run(docId, { kind: 'deleteAnnotations', page: annot.page, ids: [annot.id] })
      return
    }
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
      className={cn(
        'absolute z-30 resize-none overflow-hidden p-0 outline-2 outline-sky-500',
        typewriter ? 'leading-[1.2] whitespace-pre [field-sizing:content]' : 'leading-[1.15]'
      )}
      style={{
        left: at[0],
        top: at[1],
        ...(typewriter
          ? { minWidth: at[2] - at[0], minHeight: at[3] - at[1], padding: `0 ${0.25 * size}px 0 0` }
          : { width: at[2] - at[0], height: at[3] - at[1], padding: `${2 * scale}px ${2 * scale}px` }),
        fontFamily: font?.css,
        fontSize: size,
        color: css(annot.font?.color ?? [0]),
        // The page bitmap still shows the old text underneath: cover it.
        background: annot.color.length > 0 ? css(annot.color) : 'white'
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
