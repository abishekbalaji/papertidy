import { useEffect, useRef } from 'react'
import {
  Bold,
  Italic,
  MousePointer2,
  TextAlignCenter,
  TextAlignEnd,
  TextAlignJustify,
  TextAlignStart,
  TextCursorInput,
  Type,
  X,
  ImagePlus,
  Link2,
  ImageUp,
  Trash2,
  type LucideIcon
} from 'lucide-react'
import type { TextAlign } from '@shared/text/text-layout'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import type { CommandBus } from '../../state/commands'
import type { RenderService } from '../render-service'
import { pageVersion, useViews, views } from '../view-store'
import { LinkDialog } from './LinkDialog'
import { focusPageLines } from './LineNavigator'
import { chooseImage, deleteSelectedContent, replaceSelectedImage, writeText } from './actions'
import {
  contentEdit,
  loadContentObjects,
  specOf,
  styleOf,
  useContentEdit,
  type ContentTool,
  type TextStyle
} from './content-store'
import { BUILT_IN_FAMILIES, loadSystemFonts, useFontFamilies } from './font-source'
import { rgbCss } from './text-css'

const TOOLS: readonly { readonly id: ContentTool; readonly label: string; readonly icon: LucideIcon }[] = [
  { id: 'select', label: 'Select content', icon: MousePointer2 },
  { id: 'edittext', label: 'Edit the page’s text', icon: TextCursorInput },
  { id: 'text', label: 'Add text', icon: Type },
  { id: 'image', label: 'Add image', icon: ImagePlus },
  { id: 'link', label: 'Add a link', icon: Link2 }
]

const SIZES = [6, 8, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 32, 36, 48, 60, 72] as const

const COLOURS: readonly { readonly name: string; readonly color: readonly [number, number, number] }[] = [
  { name: 'Black', color: [0, 0, 0] },
  { name: 'Grey', color: [0.4, 0.4, 0.4] },
  { name: 'Blue', color: [0.1, 0.2, 0.6] },
  { name: 'Red', color: [0.8, 0.1, 0.1] },
  { name: 'Green', color: [0.1, 0.5, 0.2] }
]

const ALIGNS: readonly { readonly id: TextAlign; readonly label: string; readonly icon: LucideIcon }[] = [
  { id: 'left', label: 'Align left', icon: TextAlignStart },
  { id: 'center', label: 'Centre', icon: TextAlignCenter },
  { id: 'right', label: 'Align right', icon: TextAlignEnd },
  { id: 'justify', label: 'Justify', icon: TextAlignJustify }
]

/**
 * View > Edit Content (M8): add text as part of the page, and select,
 * move and change what PaperTidy added. A style change applies to the text
 * being typed, or to the selected text box at once, and to new text.
 */
export function EditContentToolbar({
  docId,
  render,
  commands
}: {
  docId: string
  render: RenderService
  commands: CommandBus
}): React.JSX.Element | null {
  const on = useContentEdit((s) => s.on)
  const tool = useContentEdit((s) => s.tool)
  const style = useContentEdit((s) => s.editing?.style ?? s.style)
  const system = useFontFamilies((s) => s.system)
  const selectedKind = useContentEdit((s) => (s.selected?.docId === docId ? s.selected.kind : null))
  const linkDialog = useContentEdit((s) => s.linkDialog)
  const pageCount = useViews((s) => s.views[docId]?.sizes.length ?? 0)
  // Chromium reports no click count (D-003), so keyboard presses are told apart by their keys.
  const byKeyboard = useRef(false)

  useEffect(() => {
    if (on) void loadSystemFonts()
  }, [on])

  // Delete and Esc, once for the whole pane (each page has its own layer).
  useEffect(() => {
    if (!on) return
    const onKey = (e: KeyboardEvent): void => {
      const t = e.target as Element | null
      if (t && t.closest('input, textarea, select, [contenteditable="true"]') !== null) return
      const s = contentEdit.get()
      if ((e.key === 'Delete' || e.key === 'Backspace') && s.selected?.docId === docId && !s.editing) {
        e.preventDefault()
        e.stopImmediatePropagation()
        void deleteSelectedContent(commands)
      } else if (e.key === 'Escape' && (s.selected || s.tool !== 'select')) {
        e.stopImmediatePropagation()
        contentEdit.clear()
        contentEdit.setTool('select')
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => {
      window.removeEventListener('keydown', onKey, true)
    }
  }, [on, docId, commands])

  if (!on) return null

  /** A style change: the editor, the selected text box, and new text all follow it. */
  const apply = async (patch: Partial<TextStyle>): Promise<void> => {
    const s = contentEdit.get()
    contentEdit.setStyle(patch)
    if (s.editing || !s.selected || s.selected.docId !== docId) return
    const { page, id } = s.selected
    const v = views.get(docId)
    if (!v) return
    const obj = (await loadContentObjects(render, docId, page, pageVersion(v, page))).find((o) => o.id === id)
    if (!obj?.text) return
    const next = { ...styleOf(obj.text), ...patch }
    await writeText(render, commands, docId, page, specOf(obj.text.text, next), { id })
  }

  return (
    <div
      data-edit-toolbar
      role="toolbar"
      aria-label="Edit content"
      data-testid="edit-content-toolbar"
      className="flex h-10 shrink-0 items-center gap-1 border-b bg-muted/40 px-2 text-sm"
    >
      <span className="mr-2 font-medium">Edit Content</span>
      {TOOLS.map((t) => (
        <Button
          key={t.id}
          variant="ghost"
          size="icon-sm"
          aria-label={t.label}
          aria-pressed={tool === t.id}
          title={t.label}
          data-testid={`content-tool-${t.id}`}
          className={cn(tool === t.id && 'bg-accent text-accent-foreground')}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') byKeyboard.current = true
          }}
          onPointerDown={() => {
            byKeyboard.current = false
          }}
          onClick={() => {
            if (t.id !== 'image') {
              contentEdit.setTool(t.id)
              // Edit Text chosen from the keyboard: on to the current page's lines (X1).
              if (t.id === 'edittext' && byKeyboard.current)
                void focusPageLines(render, docId, views.get(docId)?.page ?? 0, 1, 'first', true)
              return
            }
            // The picture first, then click or drag where it goes.
            void chooseImage().then((img) => {
              if (img) contentEdit.placeImage(img)
            })
          }}
        >
          <t.icon />
        </Button>
      ))}
      <div className="mx-2 h-5 w-px bg-border" />
      <select
        aria-label="Font"
        data-testid="content-font"
        className="h-7 max-w-44 rounded border bg-background px-1 text-xs"
        value={style.family}
        onChange={(e) => void apply({ family: e.target.value })}
      >
        <optgroup label="Built in">
          {BUILT_IN_FAMILIES.map((f) => (
            <option key={f.name} value={f.name}>
              {f.name}
            </option>
          ))}
        </optgroup>
        {system && system.length > 0 && (
          <optgroup label="On this computer">
            {system.map((f) => (
              <option key={f.name} value={f.name}>
                {f.name}
              </option>
            ))}
          </optgroup>
        )}
      </select>
      {(
        [
          ['bold', 'Bold', Bold],
          ['italic', 'Italic', Italic]
        ] as const
      ).map(([key, label, Icon]) => (
        <Button
          key={key}
          variant="ghost"
          size="icon-sm"
          aria-label={label}
          aria-pressed={style[key]}
          data-testid={`content-${key}`}
          className={cn(style[key] && 'bg-accent')}
          onMouseDown={(e) => {
            e.preventDefault()
          }}
          onClick={() => void apply({ [key]: !style[key] })}
        >
          <Icon />
        </Button>
      ))}
      <select
        aria-label="Font size"
        data-testid="content-size"
        className="h-7 rounded border bg-background px-1 text-xs"
        value={style.size}
        onChange={(e) => void apply({ size: Number(e.target.value) })}
      >
        {[...new Set([...SIZES, style.size])]
          .sort((a, b) => a - b)
          .map((s) => (
            <option key={s} value={s}>
              {s} pt
            </option>
          ))}
      </select>
      <div className="mx-1 flex items-center gap-1" role="radiogroup" aria-label="Colour">
        {COLOURS.map((c) => {
          const chosen = c.color.every((v, i) => Math.abs(v - (style.color[i] ?? -1)) < 1e-3)
          return (
            <button
              key={c.name}
              type="button"
              role="radio"
              aria-checked={chosen}
              aria-label={c.name}
              title={c.name}
              data-testid={`content-color-${c.name.toLowerCase()}`}
              className={cn(
                'size-5 rounded-full border border-black/20',
                chosen && 'ring-2 ring-ring ring-offset-1 ring-offset-background'
              )}
              style={{ background: rgbCss(c.color) }}
              onMouseDown={(e) => {
                e.preventDefault()
              }}
              onClick={() => void apply({ color: c.color })}
            />
          )
        })}
      </div>
      {ALIGNS.map((a) => (
        <Button
          key={a.id}
          variant="ghost"
          size="icon-sm"
          aria-label={a.label}
          aria-pressed={style.align === a.id}
          data-testid={`content-align-${a.id}`}
          className={cn(style.align === a.id && 'bg-accent')}
          onMouseDown={(e) => {
            e.preventDefault()
          }}
          onClick={() => void apply({ align: a.id })}
        >
          <a.icon />
        </Button>
      ))}
      {linkDialog?.docId === docId && (
        <LinkDialog state={linkDialog} pageCount={pageCount} commands={commands} />
      )}
      {selectedKind === 'link' && (
        <>
          <div className="mx-2 h-5 w-px bg-border" />
          <Button
            variant="ghost"
            size="sm"
            data-testid="content-delete-link"
            onClick={() => void deleteSelectedContent(commands)}
          >
            <Trash2 /> Delete link
          </Button>
        </>
      )}
      {selectedKind === 'image' && (
        <>
          <div className="mx-2 h-5 w-px bg-border" />
          <Button
            variant="ghost"
            size="sm"
            data-testid="content-replace-image"
            onClick={() => void replaceSelectedImage(commands)}
          >
            <ImageUp /> Replace…
          </Button>
          <Button
            variant="ghost"
            size="sm"
            data-testid="content-delete"
            onClick={() => void deleteSelectedContent(commands)}
          >
            <Trash2 /> Delete
          </Button>
        </>
      )}
      <span className="ml-3 truncate text-xs text-muted-foreground">
        {tool === 'edittext'
          ? 'Click a line of the page’s text to change it (experimental).'
          : tool === 'text'
            ? 'Click or drag on the page, then type.'
            : tool === 'image'
              ? 'Click or drag on the page to place the picture.'
              : tool === 'link'
                ? 'Drag over the area that should be a link.'
                : 'Double-click text to change it. Drag a corner to resize a picture.'}
      </span>
      <Button
        variant="ghost"
        size="sm"
        className="ml-auto"
        onClick={() => {
          contentEdit.toggle()
        }}
      >
        <X /> Done
      </Button>
    </div>
  )
}
