import { useEffect, useRef, useState } from 'react'
import { certSign } from '../certsign/cert-sign'
import type { FieldInfo, PageSize, ViewRotation } from '@shared/engine-types'
import { pageRectToPixels } from '@shared/geometry'
import { toast } from 'sonner'
import { cn } from '@/lib/utils'
import type { CommandBus } from '../../state/commands'
import { useTools } from '../annotations/tool-store'
import { CSS_PX_PER_PT } from '../core/layout'
import type { RenderService } from '../render-service'
import { formUi, loadFields, useFormUi } from './form-store'
import { designer, useDesigner } from './designer'
import { opensEditor, prefetchTabIndex, tabFrom } from './navigation'

/**
 * Form fields over one page (M6). The page bitmap shows each field's
 * appearance; this layer adds what's clickable: a text editor that opens
 * over a text field, check boxes and radio buttons that toggle, native
 * selects for choices. Each change is one command (one undo step); the
 * page re-renders with the new appearance.
 */
export function FormLayer({
  render,
  commands,
  docId,
  page,
  version,
  size,
  zoom,
  rotation
}: {
  render: RenderService
  commands: CommandBus
  docId: string
  page: number
  version: number
  size: PageSize
  zoom: number
  rotation: ViewRotation
}): React.JSX.Element | null {
  const [fields, setFields] = useState<readonly FieldInfo[]>([])
  const highlight = useFormUi((s) => s.highlight)
  const editing = useFormUi((s) =>
    s.editing?.docId === docId && s.editing.page === page ? s.editing.id : null
  )
  // A drawing tool owns the pointer (M4): fields don't catch its clicks.
  const drawing = useTools((s) => s.tool !== 'select')
  const designing = useDesigner((s) => s.on)
  const designTool = useDesigner((s) => s.tool)
  useEffect(() => {
    let live = true
    void loadFields(render, docId, page, version).then((list) => {
      if (live) setFields(list)
      if (list.length > 0) prefetchTabIndex(render.host, docId)
    })
    return () => {
      live = false
    }
  }, [render, docId, page, version])
  // The focused field (Tab, or a click) gets the focus back after this page re-renders.
  const focus = useFormUi((s) => (s.focus?.docId === docId && s.focus.page === page ? s.focus : null))
  useEffect(() => {
    if (!focus || !fields.some((f) => f.id === focus.id)) return
    requestAnimationFrame(() => {
      // Something else may have taken over meanwhile (Tab opened another field's editor).
      const now = useFormUi.getState().focus
      if (now?.docId !== focus.docId || now.id !== focus.id) return
      const el = document.querySelector<HTMLElement>(`[data-field-id="${focus.id}"]`)
      if (opensEditor(focus.kind, el ?? undefined)) formUi.edit(focus)
      else if (el && document.activeElement !== el) el.focus()
    })
  }, [focus, fields])

  if (fields.length === 0) return null
  if (designing)
    return (
      <DesignLayer
        fields={fields}
        docId={docId}
        page={page}
        size={size}
        zoom={zoom}
        rotation={rotation}
        commands={commands}
        drawing={designTool !== 'select'}
      />
    )
  const scale = zoom * CSS_PX_PER_PT
  const view = { pageBounds: [0, 0, size.width, size.height] as const, scale, rotation }
  const run = (f: FieldInfo, value: string | readonly string[]): void => {
    const same =
      typeof value === 'string' ? value === f.value : value.join('\u0000') === f.values.join('\u0000')
    if (!same) void commands.run(docId, { kind: 'setFieldValue', page, id: f.id, value })
  }

  return (
    <div
      className="pointer-events-none absolute inset-0"
      data-testid="form-layer"
      onKeyDown={(e) => {
        const target = e.target as HTMLElement
        const id = Number(target.dataset['fieldId'])
        if (!Number.isInteger(id)) return
        if (e.key === 'Tab') {
          // From a check box, radio button or dropdown: the next field in tab order.
          e.preventDefault()
          void tabFrom(render.host, { docId, page, id }, e.shiftKey ? -1 : 1)
        } else if (e.key === ' ' || e.key === 'Enter') {
          // The button's own click toggles it; the viewer mustn't take the key (Space scrolls).
          e.stopPropagation()
        }
      }}
    >
      {fields.map((f) => {
        const [x0, y0, x1, y1] = pageRectToPixels(f.rect, view)
        const style = { left: x0, top: y0, width: x1 - x0, height: y1 - y0 }
        const tint = highlight && f.kind !== 'signature' && !f.readOnly
        const common = {
          'data-field': f.name,
          'data-field-id': f.id,
          'data-testid': 'form-field',
          title: f.tooltip || f.name
        }
        // Check boxes, radio buttons and dropdowns: remember the focus across page re-renders.
        const at = { docId, page, id: f.id }
        const tracked = {
          onFocus: () => {
            formUi.focus(at, f.kind)
          },
          onBlur: (e: React.FocusEvent<HTMLElement>) => {
            const el = e.currentTarget
            // Removed by a page re-render: keep it, the new layer takes the focus back.
            setTimeout(() => {
              if (el.isConnected) formUi.blurred(at)
            }, 0)
          }
        }
        const look = cn(
          'absolute rounded-[1px]',
          // Only the fields take clicks (the page under them gets the rest); none while drawing.
          drawing ? 'pointer-events-none' : 'pointer-events-auto',
          tint && 'bg-sky-400/15 hover:bg-sky-400/25',
          highlight && f.required && 'outline outline-1 outline-red-500'
        )
        if (f.kind === 'button' && !f.readOnly)
          return (
            <button
              key={f.id}
              type="button"
              aria-label={f.name}
              {...common}
              title={f.action === 'reset' ? 'Reset the form' : 'PaperTidy doesn’t run this button’s action'}
              className={cn(look, f.action === 'reset' ? 'cursor-pointer' : 'cursor-not-allowed')}
              style={style}
              onClick={() => {
                if (f.action === 'reset') void commands.run(docId, { kind: 'pressButton', page, id: f.id })
                else
                  toast.message('PaperTidy doesn’t run this button’s action.', {
                    description: 'Scripts and sending forms never run in PaperTidy.'
                  })
              }}
            />
          )
        if (f.kind === 'signature' && !f.readOnly && f.value !== 'signed')
          return (
            <button
              key={f.id}
              type="button"
              {...common}
              aria-label={`${f.name} (signature field: sign with a Digital ID)`}
              title="Sign here with a Digital ID"
              className={cn(look, 'cursor-pointer hover:bg-sky-400/15')}
              style={style}
              onClick={() => {
                certSign.open(docId, { kind: 'field', page, widget: f.id })
              }}
            />
          )
        if (f.readOnly || f.kind === 'signature' || f.kind === 'button')
          return (
            <div
              key={f.id}
              {...common}
              aria-label={`${f.name} (${f.readOnly ? 'read-only' : f.kind === 'signature' ? 'signature field' : 'button'})`}
              className={cn(look, 'pointer-events-none')}
              style={style}
            />
          )
        if (f.kind === 'checkbox' || f.kind === 'radio')
          return (
            <button
              key={f.id}
              type="button"
              role={f.kind}
              aria-checked={f.checked}
              aria-label={f.name}
              {...common}
              {...tracked}
              className={cn(look, 'cursor-pointer')}
              style={style}
              onClick={() => {
                void commands.run(docId, { kind: 'toggleField', page, id: f.id })
              }}
            />
          )
        if (f.kind === 'combo' && !f.editable)
          // The tint on a box; the native select over it is invisible (the page shows the value).
          return (
            <div key={f.id} className={look} style={style}>
              <select
                aria-label={f.name}
                {...common}
                {...tracked}
                className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
                value={f.value}
                onChange={(e) => {
                  run(f, e.target.value)
                }}
              >
                {!f.options.some((o) => o.value === f.value) && <option value={f.value}>{f.value}</option>}
                {f.options.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </div>
          )
        if (editing === f.id)
          return (
            <FieldEditor
              key={f.id}
              field={f}
              style={style}
              scale={scale}
              onCommit={(value) => {
                formUi.stopEditing()
                run(f, value)
              }}
              onCancel={() => {
                formUi.stopEditing()
              }}
              onTab={(dir) => {
                void tabFrom(render.host, { docId, page, id: f.id }, dir)
              }}
            />
          )
        return (
          <button
            key={f.id}
            type="button"
            aria-label={f.name}
            {...common}
            className={cn(look, 'cursor-text')}
            style={style}
            onClick={() => {
              formUi.edit({ docId, page, id: f.id })
            }}
          />
        )
      })}
    </div>
  )
}

/** The editor over a text field, an editable combo or a list box while it is open. */
function FieldEditor({
  field: f,
  style,
  scale,
  onCommit,
  onCancel,
  onTab
}: {
  field: FieldInfo
  style: React.CSSProperties
  scale: number
  onCommit: (value: string | readonly string[]) => void
  onCancel: () => void
  onTab: (dir: 1 | -1) => void
}): React.JSX.Element {
  // What's typed so far survives the page re-rendering under the editor (form-store).
  // Null until something is typed: the editor shows the field's value as it is now (it may
  // have opened while the page's fields were reloading). A draft survives re-renders (form-store).
  const [typed, setTyped] = useState<string | null>(() => useFormUi.getState().editing?.draft ?? null)
  const [picked, setPicked] = useState<readonly string[] | null>(
    () => useFormUi.getState().editing?.chosen ?? null
  )
  const text = typed ?? f.value
  const chosen = picked ?? f.values
  const done = useRef(false)
  const height = typeof style.height === 'number' ? style.height : 20
  // "Auto" font size: fit a line in the box (MuPDF does the same for the appearance).
  const px = f.fontSize > 0 ? f.fontSize * scale : Math.max(8, Math.min(height * 0.7, 12 * scale))
  const commit = (value: string | readonly string[]): void => {
    if (done.current) return
    done.current = true
    onCommit(value)
  }
  const cancel = (): void => {
    if (done.current) return
    done.current = true
    onCancel()
  }
  const keys = (e: React.KeyboardEvent): void => {
    e.stopPropagation()
    if (e.key === 'Tab') {
      e.preventDefault()
      commit(f.kind === 'list' ? chosen : text)
      onTab(e.shiftKey ? -1 : 1)
    } else if (e.key === 'Escape') {
      e.preventDefault()
      cancel()
    } else if (e.key === 'Enter' && !(f.multiline && !e.ctrlKey)) {
      e.preventDefault()
      commit(f.kind === 'list' ? chosen : text)
    }
  }
  const boxClass =
    'pointer-events-auto absolute z-10 rounded-[1px] border border-sky-500 bg-white text-black outline-none'

  if (f.kind === 'list')
    return (
      <select
        data-testid="field-editor"
        aria-label={f.name}
        autoFocus
        multiple={f.multiSelect}
        size={Math.max(2, Math.min(8, f.options.length))}
        className={boxClass}
        style={{ ...style, fontSize: px }}
        value={f.multiSelect ? [...chosen] : (chosen[0] ?? '')}
        onChange={(e) => {
          const values = Array.from(e.target.selectedOptions, (o) => o.value)
          if (f.multiSelect) {
            setPicked(values)
            formUi.setChosen(values)
          } else commit(values)
        }}
        onBlur={() => {
          commit(chosen)
        }}
        onKeyDown={keys}
      >
        {f.options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    )

  const combStyle: React.CSSProperties =
    f.comb && f.maxLen > 0 && typeof style.width === 'number'
      ? (() => {
          const cell = style.width / f.maxLen
          const glyph = px * 0.6
          return {
            fontFamily: 'ui-monospace, monospace',
            letterSpacing: Math.max(0, cell - glyph),
            paddingLeft: Math.max(0, (cell - glyph) / 2)
          }
        })()
      : {}
  const common = {
    'data-testid': 'field-editor',
    'aria-label': f.name,
    autoFocus: true,
    className: boxClass,
    value: text,
    maxLength: f.maxLen > 0 ? f.maxLen : undefined,
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      setTyped(e.target.value)
      formUi.setDraft(e.target.value)
    },
    onBlur: () => {
      commit(text)
    },
    onKeyDown: keys,
    onFocus: (e: React.FocusEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      // Just opened: select it all; back after a re-render: carry on typing at the end.
      if (useFormUi.getState().editing?.fresh) {
        e.target.select()
        formUi.opened()
      } else {
        const end = e.target.value.length
        e.target.setSelectionRange(end, end)
      }
    }
  }
  const textStyle: React.CSSProperties = {
    ...style,
    fontSize: px,
    fontFamily: 'Helvetica, Arial, sans-serif',
    padding: '0 2px',
    textAlign: f.align === 1 ? 'center' : f.align === 2 ? 'right' : 'left',
    ...combStyle
  }
  if (f.multiline) return <textarea {...common} style={{ ...textStyle, resize: 'none', lineHeight: 1.15 }} />
  if (f.kind === 'combo')
    return (
      <>
        <input {...common} list={`opts-${f.id}`} style={textStyle} />
        <datalist id={`opts-${f.id}`}>
          {f.options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </datalist>
      </>
    )
  return <input {...common} type={f.password ? 'password' : 'text'} style={textStyle} />
}

/** Prepare Form (M6 Part B): fields as boxes with their names; click to select, Delete removes. */
function DesignLayer({
  fields,
  docId,
  page,
  size,
  zoom,
  rotation,
  commands,
  drawing
}: {
  fields: readonly FieldInfo[]
  docId: string
  page: number
  size: PageSize
  zoom: number
  rotation: ViewRotation
  commands: CommandBus
  drawing: boolean
}): React.JSX.Element {
  const selected = useDesigner((s) =>
    s.selected?.docId === docId && s.selected.page === page ? s.selected.id : null
  )
  const view = { pageBounds: [0, 0, size.width, size.height] as const, scale: zoom * CSS_PX_PER_PT, rotation }
  return (
    <div className="pointer-events-none absolute inset-0" data-testid="design-layer">
      {fields.map((f) => {
        const [x0, y0, x1, y1] = pageRectToPixels(f.rect, view)
        return (
          <button
            key={f.id}
            type="button"
            data-testid="design-field"
            data-field={f.name}
            data-field-id={f.id}
            aria-label={`${f.name} (field)`}
            aria-pressed={selected === f.id}
            className={cn(
              'absolute rounded-[1px] border border-dashed border-sky-600 bg-sky-400/10 outline-none',
              drawing ? 'pointer-events-none' : 'pointer-events-auto cursor-default',
              selected === f.id && 'border-solid ring-2 ring-sky-600'
            )}
            style={{ left: x0, top: y0, width: x1 - x0, height: y1 - y0 }}
            onClick={() => {
              designer.select({ docId, page, id: f.id })
            }}
            onKeyDown={(e) => {
              if (e.key !== 'Delete' && e.key !== 'Backspace') return
              e.preventDefault()
              e.stopPropagation()
              designer.select(null)
              void commands.run(docId, { kind: 'deleteFields', page, ids: [f.id] })
            }}
          >
            <span className="pointer-events-none absolute -top-4 left-0 rounded-sm bg-sky-600 px-1 text-[10px] leading-4 whitespace-nowrap text-white">
              {f.name}
            </span>
          </button>
        )
      })}
    </div>
  )
}
