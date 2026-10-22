import { useEffect, useState } from 'react'
import {
  CheckSquare,
  ChevronDownSquare,
  CircleDot,
  MousePointer2,
  PenLine,
  TextCursorInput,
  Trash2,
  X
} from 'lucide-react'
import { toast } from 'sonner'
import type { FieldInfo, FieldProps } from '@shared/engine-types'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { cn } from '@/lib/utils'
import type { CommandBus } from '../../state/commands'
import type { RenderService } from '../render-service'
import { pageVersion, useViews } from '../view-store'
import { designer, useDesigner } from './designer'
import { loadFields } from './form-store'

const TOOLS = [
  ['select', 'Select fields', MousePointer2],
  ['text', 'Text field', TextCursorInput],
  ['checkbox', 'Check box', CheckSquare],
  ['radio', 'Radio button', CircleDot],
  ['combo', 'Dropdown', ChevronDownSquare],
  ['signature', 'Signature field', PenLine]
] as const

/** The Prepare Form toolbar (M6 Part B): pick a kind of field and draw it on the page. */
export function FormToolbar(): React.JSX.Element | null {
  const on = useDesigner((s) => s.on)
  const tool = useDesigner((s) => s.tool)
  if (!on) return null
  return (
    <div
      role="toolbar"
      aria-label="Prepare form"
      data-testid="form-toolbar"
      className="flex h-10 shrink-0 items-center gap-1 border-b bg-muted/40 px-2 text-sm"
    >
      <span className="mr-2 font-medium">Prepare Form</span>
      {TOOLS.map(([id, label, Icon]) => (
        <Button
          key={id}
          variant={tool === id ? 'secondary' : 'ghost'}
          size="icon-sm"
          aria-label={label}
          aria-pressed={tool === id}
          title={label}
          onClick={() => {
            designer.setTool(id)
          }}
        >
          <Icon />
        </Button>
      ))}
      <span className="ml-2 text-xs text-muted-foreground">
        {tool === 'select' ? 'Click a field to change it.' : 'Drag a box on the page, or click.'}
      </span>
      <Button
        variant="ghost"
        size="sm"
        className="ml-auto"
        onClick={() => {
          designer.close()
        }}
      >
        <X /> Done
      </Button>
    </div>
  )
}

/** The selected field's properties (name, default value, required, font size, …), each change one undo step. */
export function FieldProperties({
  docId,
  render,
  commands
}: {
  docId: string
  render: RenderService
  commands: CommandBus
}): React.JSX.Element | null {
  const on = useDesigner((s) => s.on)
  const selected = useDesigner((s) => (s.selected?.docId === docId ? s.selected : null))
  const version = useViews((s) => {
    const v = s.views[docId]
    return v && selected ? pageVersion(v, selected.page) : 0
  })
  const [field, setField] = useState<FieldInfo | null>(null)
  useEffect(() => {
    if (!selected) return
    let live = true
    void loadFields(render, docId, selected.page, version).then((list) => {
      if (live) setField(list.find((f) => f.id === selected.id) ?? null)
    })
    return () => {
      live = false
    }
  }, [render, docId, selected, version])
  if (!on) return null
  const f = selected && field?.id === selected.id ? field : null
  const set = (props: FieldProps): void => {
    if (!f || !selected) return
    void commands.run(docId, { kind: 'setFieldProps', page: selected.page, id: f.id, props })
  }
  return (
    <aside
      data-testid="field-properties"
      aria-label="Field properties"
      className="flex w-64 shrink-0 flex-col gap-3 overflow-y-auto border-l bg-muted/30 p-3 text-sm"
    >
      {!f ? (
        <p className="text-muted-foreground">Select a field to change its name, default value and more.</p>
      ) : (
        <FieldForm key={`${f.id}|${version}`} field={f} onChange={set} />
      )}
      {f && selected && (
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            designer.select(null)
            void commands.run(docId, { kind: 'deleteFields', page: selected.page, ids: [f.id] })
          }}
        >
          <Trash2 /> Delete field
        </Button>
      )}
    </aside>
  )
}

function FieldForm({
  field: f,
  onChange
}: {
  field: FieldInfo
  onChange: (p: FieldProps) => void
}): React.JSX.Element {
  const [name, setName] = useState(f.name)
  const [dv, setDv] = useState(f.defaultValue)
  const [size, setSize] = useState(f.fontSize === 0 ? '' : String(f.fontSize))
  const [options, setOptions] = useState(f.options.map((o) => o.label).join('\n'))
  const [exportValue, setExportValue] = useState(f.onValue)
  // Check boxes answer at once; the panel is rebuilt with the field's new state when it reloads.
  const [required, setRequired] = useState(f.required)
  const [multiline, setMultiline] = useState(f.multiline)
  const [onByDefault, setOnByDefault] = useState(f.defaultValue === f.onValue)
  const button = f.kind === 'checkbox' || f.kind === 'radio'
  const commitName = (): void => {
    const n = name.trim()
    if (n && n !== f.name) onChange({ name: n })
    else setName(f.name)
  }
  const enter = (e: React.KeyboardEvent<HTMLElement>, commit: () => void): void => {
    e.stopPropagation()
    if (e.key === 'Enter' && !(e.target instanceof HTMLTextAreaElement)) commit()
  }
  return (
    <>
      <p className="text-xs text-muted-foreground">
        {
          {
            text: 'Text field',
            checkbox: 'Check box',
            radio: 'Radio button',
            combo: 'Dropdown',
            list: 'List box',
            signature: 'Signature field',
            button: 'Button'
          }[f.kind]
        }
      </p>
      <div className="flex flex-col gap-1">
        <Label htmlFor="fp-name">Name</Label>
        <Input
          id="fp-name"
          data-testid="fp-name"
          value={name}
          onChange={(e) => {
            setName(e.target.value)
          }}
          onBlur={commitName}
          onKeyDown={(e) => {
            enter(e, commitName)
          }}
        />
      </div>
      {f.kind !== 'signature' && (
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            data-testid="fp-required"
            checked={required}
            onChange={(e) => {
              setRequired(e.target.checked)
              onChange({ required: e.target.checked })
            }}
          />
          Required
        </label>
      )}
      {f.kind === 'text' && (
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={multiline}
            onChange={(e) => {
              setMultiline(e.target.checked)
              onChange({ multiline: e.target.checked })
            }}
          />
          Several lines
        </label>
      )}
      {(f.kind === 'text' || f.kind === 'combo' || f.kind === 'list') && (
        <>
          <div className="flex flex-col gap-1">
            <Label htmlFor="fp-size">Font size</Label>
            <Input
              id="fp-size"
              data-testid="fp-size"
              inputMode="numeric"
              placeholder="Auto"
              value={size}
              onChange={(e) => {
                setSize(e.target.value)
              }}
              onBlur={() => {
                const n = size.trim() === '' ? 0 : Number(size)
                if (Number.isFinite(n) && n >= 0 && n <= 200 && n !== f.fontSize) onChange({ fontSize: n })
                else setSize(f.fontSize === 0 ? '' : String(f.fontSize))
              }}
              onKeyDown={(e) => {
                enter(e, () => {
                  e.currentTarget.blur()
                })
              }}
            />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="fp-default">Default value</Label>
            <Input
              id="fp-default"
              data-testid="fp-default"
              value={dv}
              onChange={(e) => {
                setDv(e.target.value)
              }}
              onBlur={() => {
                if (dv !== f.defaultValue) onChange({ defaultValue: dv })
              }}
              onKeyDown={(e) => {
                enter(e, () => {
                  e.currentTarget.blur()
                })
              }}
            />
          </div>
        </>
      )}
      {(f.kind === 'combo' || f.kind === 'list') && (
        <div className="flex flex-col gap-1">
          <Label htmlFor="fp-options">Options, one per line</Label>
          <textarea
            id="fp-options"
            data-testid="fp-options"
            rows={5}
            className="rounded-md border bg-background px-2 py-1"
            value={options}
            onChange={(e) => {
              setOptions(e.target.value)
            }}
            onBlur={() => {
              const list = options
                .split('\n')
                .map((o) => o.trim())
                .filter((o) => o !== '')
              if (list.length === 0) {
                toast.error('A dropdown needs at least one option.')
                setOptions(f.options.map((o) => o.label).join('\n'))
              } else if (list.join('\n') !== f.options.map((o) => o.label).join('\n'))
                onChange({ options: list })
            }}
            onKeyDown={(e) => {
              e.stopPropagation()
            }}
          />
        </div>
      )}
      {button && (
        <>
          <div className="flex flex-col gap-1">
            <Label htmlFor="fp-export">Value when chosen</Label>
            <Input
              id="fp-export"
              data-testid="fp-export"
              value={exportValue}
              onChange={(e) => {
                setExportValue(e.target.value)
              }}
              onBlur={() => {
                const v = exportValue.trim()
                if (v && v !== f.onValue) onChange({ exportValue: v })
                else setExportValue(f.onValue)
              }}
              onKeyDown={(e) => {
                enter(e, () => {
                  e.currentTarget.blur()
                })
              }}
            />
          </div>
          <label className={cn('flex items-center gap-2')}>
            <input
              type="checkbox"
              data-testid="fp-default-on"
              checked={onByDefault}
              onChange={(e) => {
                setOnByDefault(e.target.checked)
                onChange({ defaultValue: e.target.checked ? f.onValue : 'Off' })
              }}
            />
            Chosen by default
          </label>
        </>
      )}
    </>
  )
}
