import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import type { ActionStep, PageTextStep, WatermarkStep } from '@shared/automation/actions'
import { ANCHORS, type Anchor, type Slot } from '@shared/document/decorations'
import type { FontRef } from '@shared/text/fonts'
import { BUNDLED_LANGUAGES } from '@shared/text/ocr'
import { PRESET_LABELS, type PresetName } from '@shared/convert/optimize'
import type { SanitizeOptions } from '@shared/redaction/redaction'
import type { Permissions } from '@shared/document/security'

/**
 * Compact settings for each step of an Action (M18, answer 2): the common
 * ones. The full dialogs (Watermark…, Header & Footer…) have more.
 */

const FONTS: readonly [string, FontRef][] = [
  ['Helvetica', { kind: 'standard', name: 'Helvetica' }],
  ['Helvetica Bold', { kind: 'standard', name: 'Helvetica-Bold' }],
  ['Times', { kind: 'standard', name: 'Times-Roman' }],
  ['Courier', { kind: 'standard', name: 'Courier' }],
  ['Noto Sans (any language)', { kind: 'bundled', id: 'noto-sans' }],
  ['Noto Sans Bold', { kind: 'bundled', id: 'noto-sans-bold' }]
]
const fontKey = (f: FontRef): string =>
  f.kind === 'standard' ? f.name : f.kind === 'bundled' ? f.id : f.path

const SLOT_LABELS: readonly [Slot, string][] = [
  ['headerLeft', 'Header left'],
  ['headerCenter', 'Header centre'],
  ['headerRight', 'Header right'],
  ['footerLeft', 'Footer left'],
  ['footerCenter', 'Footer centre'],
  ['footerRight', 'Footer right']
]

const hex = (c: readonly number[]): string =>
  `#${c
    .map((v) =>
      Math.round(v * 255)
        .toString(16)
        .padStart(2, '0')
    )
    .join('')}`
const rgb = (h: string): [number, number, number] =>
  [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255) as [number, number, number]

const row = 'flex flex-wrap items-center gap-2 text-sm'
const box = 'h-8 rounded-md border bg-background px-2 text-sm'

function Check(props: {
  label: string
  checked: boolean
  onChange: (v: boolean) => void
  testId?: string
}): React.JSX.Element {
  return (
    <label className="flex items-center gap-1.5 text-sm">
      <input
        type="checkbox"
        data-testid={props.testId}
        checked={props.checked}
        onChange={(e) => {
          props.onChange(e.target.checked)
        }}
      />
      {props.label}
    </label>
  )
}

function Num(props: {
  label: string
  value: number
  min: number
  max: number
  step?: number
  onChange: (v: number) => void
  testId?: string
}): React.JSX.Element {
  return (
    <label className={row}>
      {props.label}
      <Input
        type="number"
        className="h-8 w-20"
        data-testid={props.testId}
        min={props.min}
        max={props.max}
        step={props.step ?? 1}
        value={props.value}
        onChange={(e) => {
          const v = Number(e.target.value)
          if (Number.isFinite(v)) props.onChange(Math.min(props.max, Math.max(props.min, v)))
        }}
      />
    </label>
  )
}

function FontPick({
  value,
  onChange
}: {
  value: FontRef
  onChange: (f: FontRef) => void
}): React.JSX.Element {
  return (
    <select
      className={box}
      aria-label="Font"
      value={fontKey(value)}
      onChange={(e) => {
        const f = FONTS.find(([, ref]) => fontKey(ref) === e.target.value)
        if (f) onChange(f[1])
      }}
    >
      {FONTS.map(([label, ref]) => (
        <option key={fontKey(ref)} value={fontKey(ref)}>
          {label}
        </option>
      ))}
    </select>
  )
}

export function StepEditor({
  step,
  onChange
}: {
  step: ActionStep
  onChange: (s: ActionStep) => void
}): React.JSX.Element {
  switch (step.kind) {
    case 'ocr':
      return (
        <div className="flex flex-col gap-2">
          <div className={row}>
            Languages
            {BUNDLED_LANGUAGES.map((l) => (
              <Check
                key={l.code}
                label={l.name}
                checked={step.languages.includes(l.code)}
                onChange={(on) => {
                  const langs = on ? [...step.languages, l.code] : step.languages.filter((x) => x !== l.code)
                  if (langs.length > 0 && langs.length <= 6) onChange({ ...step, languages: langs })
                }}
              />
            ))}
          </div>
          <div className={row}>
            <Check
              label="Redo pages that already have text"
              checked={step.redo}
              onChange={(redo) => {
                onChange({ ...step, redo })
              }}
            />
            <Check
              label="Straighten"
              checked={step.deskew}
              onChange={(deskew) => {
                onChange({ ...step, deskew })
              }}
            />
            <Check
              label="Fix sideways pages"
              checked={step.autoRotate}
              onChange={(autoRotate) => {
                onChange({ ...step, autoRotate })
              }}
            />
            <Check
              label="Boost faint scans"
              checked={step.contrast}
              onChange={(contrast) => {
                onChange({ ...step, contrast })
              }}
            />
          </div>
        </div>
      )
    case 'optimize':
      return (
        <div className={row}>
          Preset
          <select
            className={box}
            data-testid="step-preset"
            value={step.settings.preset === 'custom' ? 'balanced' : step.settings.preset}
            onChange={(e) => {
              onChange({ ...step, settings: { ...step.settings, preset: e.target.value as PresetName } })
            }}
          >
            {(['lossless', 'high', 'balanced', 'smallest'] as const).map((p) => (
              <option key={p} value={p}>
                {PRESET_LABELS[p]}
              </option>
            ))}
          </select>
          <Check
            label="Grayscale"
            checked={step.settings.grayscale}
            onChange={(grayscale) => {
              onChange({ ...step, settings: { ...step.settings, grayscale } })
            }}
          />
        </div>
      )
    case 'watermark':
      return <WatermarkEditor step={step} onChange={onChange} />
    case 'headerFooter':
    case 'bates':
      return <PageTextEditor step={step} onChange={onChange} />
    case 'flatten':
      return (
        <div className={row}>
          <Check
            label="Comments and markup"
            checked={step.annotations}
            onChange={(annotations) => {
              if (annotations || step.forms) onChange({ ...step, annotations })
            }}
          />
          <Check
            label="Form fields"
            checked={step.forms}
            onChange={(forms) => {
              if (forms || step.annotations) onChange({ ...step, forms })
            }}
          />
        </div>
      )
    case 'sanitize': {
      const items: [keyof SanitizeOptions, string][] = [
        ['metadata', 'Metadata'],
        ['hiddenText', 'Hidden text'],
        ['attachments', 'Attachments'],
        ['scripts', 'Scripts and actions'],
        ['comments', 'Comments'],
        ['hiddenLayers', 'Hidden layers']
      ]
      return (
        <div className={row}>
          {items.map(([k, label]) => (
            <Check
              key={k}
              label={label}
              checked={step.options[k]}
              onChange={(v) => {
                const options = { ...step.options, [k]: v }
                if (Object.values(options).some(Boolean)) onChange({ ...step, options })
              }}
            />
          ))}
        </div>
      )
    }
    case 'security': {
      const set = (p: Partial<Permissions>): void => {
        onChange({ ...step, permissions: { ...step.permissions, ...p } })
      }
      return (
        <div className="flex flex-col gap-2">
          <div className={row}>
            <select
              className={box}
              aria-label="Encryption"
              value={step.method}
              onChange={(e) => {
                onChange({ ...step, method: e.target.value === 'aes-128' ? 'aes-128' : 'aes-256' })
              }}
            >
              <option value="aes-256">AES-256</option>
              <option value="aes-128">AES-128</option>
            </select>
            <Check
              label="Open password"
              testId="step-open-password"
              checked={step.openPassword}
              onChange={(openPassword) => {
                if (openPassword || step.permissionsPassword) onChange({ ...step, openPassword })
              }}
            />
            <Check
              label="Permissions password"
              checked={step.permissionsPassword}
              onChange={(permissionsPassword) => {
                if (permissionsPassword || step.openPassword) onChange({ ...step, permissionsPassword })
              }}
            />
          </div>
          {step.permissionsPassword && (
            <div className={row}>
              Printing
              <select
                className={box}
                value={step.permissions.print}
                onChange={(e) => {
                  set({ print: e.target.value as Permissions['print'] })
                }}
              >
                <option value="high">Allowed</option>
                <option value="low">Low resolution</option>
                <option value="none">Not allowed</option>
              </select>
              <Check
                label="Copying"
                checked={step.permissions.copy}
                onChange={(copy) => {
                  set({ copy })
                }}
              />
              <Check
                label="Changes"
                checked={step.permissions.edit}
                onChange={(edit) => {
                  set({ edit })
                }}
              />
              <Check
                label="Comments"
                checked={step.permissions.comments}
                onChange={(comments) => {
                  set({ comments })
                }}
              />
              <Check
                label="Forms"
                checked={step.permissions.fillForms}
                onChange={(fillForms) => {
                  set({ fillForms })
                }}
              />
              <Check
                label="Pages"
                checked={step.permissions.assemble}
                onChange={(assemble) => {
                  set({ assemble })
                }}
              />
            </div>
          )}
          <p className="text-xs text-muted-foreground">
            The passwords are asked each time the Action runs; they’re never saved.
          </p>
        </div>
      )
    }
  }
}

function WatermarkEditor({
  step,
  onChange
}: {
  step: WatermarkStep
  onChange: (s: ActionStep) => void
}): React.JSX.Element {
  const choose = async (): Promise<void> => {
    const [h] = await window.papertidy.files.chooseImages('Watermark Picture')
    if (!h) return
    const bytes = new Uint8Array(await window.papertidy.files.read(h.id))
    if (!(bytes[0] === 0x89 && bytes[1] === 0x50) && !(bytes[0] === 0xff && bytes[1] === 0xd8)) {
      toast.error('Choose a PNG or JPEG picture.')
      return
    }
    let bin = ''
    for (const b of bytes) bin += String.fromCharCode(b)
    onChange({ ...step, text: null, image: btoa(bin) })
  }
  return (
    <div className="flex flex-col gap-2">
      <div className={row}>
        <label className="flex items-center gap-1.5">
          <input
            type="radio"
            checked={step.text !== null}
            onChange={() => {
              onChange({ ...step, text: step.text ?? 'DRAFT', image: null })
            }}
          />
          Text
        </label>
        <Input
          className="h-8 w-48"
          data-testid="step-watermark-text"
          disabled={step.text === null}
          value={step.text ?? ''}
          onChange={(e) => {
            onChange({ ...step, text: e.target.value })
          }}
        />
        <label className="flex items-center gap-1.5">
          <input type="radio" checked={step.image !== null} onChange={() => void choose()} />
          Picture{step.image ? ' (chosen)' : '…'}
        </label>
      </div>
      <div className={row}>
        {step.text !== null && (
          <>
            <FontPick
              value={step.look.font}
              onChange={(font) => {
                onChange({ ...step, look: { ...step.look, font } })
              }}
            />
            <Num
              label="Size"
              value={step.look.size}
              min={4}
              max={400}
              onChange={(size) => {
                onChange({ ...step, look: { ...step.look, size } })
              }}
            />
            <input
              type="color"
              aria-label="Colour"
              value={hex(step.look.color)}
              onChange={(e) => {
                onChange({ ...step, look: { ...step.look, color: rgb(e.target.value) } })
              }}
            />
          </>
        )}
        {step.image !== null && (
          <Num
            label="Width %"
            value={Math.round(step.imageScale * 100)}
            min={5}
            max={100}
            onChange={(v) => {
              onChange({ ...step, imageScale: v / 100 })
            }}
          />
        )}
        <Num
          label="Opacity %"
          value={Math.round(step.opacity * 100)}
          min={5}
          max={100}
          onChange={(v) => {
            onChange({ ...step, opacity: v / 100 })
          }}
        />
        <Num
          label="Angle"
          value={step.rotation}
          min={-360}
          max={360}
          onChange={(rotation) => {
            onChange({ ...step, rotation })
          }}
        />
        <select
          className={box}
          aria-label="Position"
          value={step.anchor}
          onChange={(e) => {
            onChange({ ...step, anchor: e.target.value as Anchor })
          }}
        >
          {ANCHORS.map((a) => (
            <option key={a} value={a}>
              {a}
            </option>
          ))}
        </select>
        <Check
          label="Behind the content"
          checked={step.behind}
          onChange={(behind) => {
            onChange({ ...step, behind })
          }}
        />
      </div>
    </div>
  )
}

function PageTextEditor({
  step,
  onChange
}: {
  step: PageTextStep
  onChange: (s: ActionStep) => void
}): React.JSX.Element {
  return (
    <div className="flex flex-col gap-2">
      <div className="grid grid-cols-3 gap-2">
        {SLOT_LABELS.map(([slot, label]) => (
          <Input
            key={slot}
            className="h-8"
            aria-label={label}
            placeholder={label}
            data-testid={`step-slot-${slot}`}
            value={step.slots[slot] ?? ''}
            onChange={(e) => {
              // An emptied slot drops out (a step keeps only the slots it fills).
              const slots = Object.fromEntries(
                Object.entries({ ...step.slots, [slot]: e.target.value }).filter(([, t]) => t !== '')
              )
              onChange({ ...step, slots })
            }}
          />
        ))}
      </div>
      <p className="text-xs text-muted-foreground">
        {'{page}'}, {'{total}'}, {'{date}'}, {'{filename}'}
        {step.kind === 'bates' ? ', {bates}' : ''} are filled in.
      </p>
      <div className={row}>
        <FontPick
          value={step.look.font}
          onChange={(font) => {
            onChange({ ...step, look: { ...step.look, font } })
          }}
        />
        <Num
          label="Size"
          value={step.look.size}
          min={4}
          max={72}
          onChange={(size) => {
            onChange({ ...step, look: { ...step.look, size } })
          }}
        />
        <Num
          label="Margin (pt)"
          value={step.margin}
          min={0}
          max={200}
          onChange={(margin) => {
            onChange({ ...step, margin })
          }}
        />
      </div>
      {step.kind === 'bates' && step.bates && (
        <div className={row}>
          Prefix
          <Input
            className="h-8 w-24"
            value={step.bates.prefix}
            onChange={(e) => {
              if (step.bates)
                onChange({ ...step, bates: { ...step.bates, prefix: e.target.value.slice(0, 50) } })
            }}
          />
          <Num
            label="First number"
            value={step.bates.start}
            min={0}
            max={1e9}
            onChange={(start) => {
              if (step.bates) onChange({ ...step, bates: { ...step.bates, start } })
            }}
          />
          <Num
            label="Digits"
            value={step.bates.digits}
            min={1}
            max={12}
            onChange={(digits) => {
              if (step.bates) onChange({ ...step, bates: { ...step.bates, digits } })
            }}
          />
          <span className="text-xs text-muted-foreground">Numbers count on from file to file.</span>
        </div>
      )}
    </div>
  )
}

/** Reorder and remove buttons for a step row. */
export function StepButtons(props: {
  first: boolean
  last: boolean
  onUp: () => void
  onDown: () => void
  onRemove: () => void
}): React.JSX.Element {
  return (
    <div className="flex gap-1">
      <Button
        type="button"
        size="sm"
        variant="ghost"
        aria-label="Move up"
        disabled={props.first}
        onClick={props.onUp}
      >
        ↑
      </Button>
      <Button
        type="button"
        size="sm"
        variant="ghost"
        aria-label="Move down"
        disabled={props.last}
        onClick={props.onDown}
      >
        ↓
      </Button>
      <Button
        type="button"
        size="sm"
        variant="ghost"
        aria-label="Remove step"
        data-testid="step-remove"
        onClick={props.onRemove}
      >
        ✕
      </Button>
    </div>
  )
}
