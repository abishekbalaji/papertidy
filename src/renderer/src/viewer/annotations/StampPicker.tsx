import { useEffect, useState } from 'react'
import { ImagePlus, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import type { StampEntry } from '@shared/ipc'
import { Button } from '@/components/ui/button'
import { tools, useTools } from './tool-store'

/** The standard stamps (ISO 32000), as the picker shows them. */
export const STANDARD_STAMPS: readonly string[] = [
  'Approved',
  'NotApproved',
  'Draft',
  'Final',
  'Confidential',
  'TopSecret',
  'ForComment',
  'ForPublicRelease',
  'NotForPublicRelease',
  'Departmental',
  'Experimental',
  'Expired',
  'AsIs',
  'Sold'
]

/** "NotForPublicRelease" → "Not For Public Release". */
export function stampLabel(name: string): string {
  return name === 'AsIs' ? 'As Is' : name.replace(/([a-z])([A-Z])/g, '$1 $2')
}

/** The stamp tool's options: which stamp it places; add or remove custom image stamps. */
export function StampPicker(): React.JSX.Element {
  const choice = useTools((s) => s.stamp)
  const [custom, setCustom] = useState<readonly StampEntry[]>([])
  useEffect(() => {
    void window.papertidy.stamps.list().then(setCustom)
  }, [])

  const value = choice.kind === 'standard' ? `std:${choice.name}` : `img:${choice.id}`
  const add = async (): Promise<void> => {
    const r = await window.papertidy.stamps.add()
    if (!r) return
    if (!r.ok) {
      toast.error('Couldn’t add the image', { description: r.message })
      return
    }
    setCustom(await window.papertidy.stamps.list())
    tools.setStamp({ kind: 'image', id: r.entry.id, name: r.entry.name })
  }
  const remove = async (): Promise<void> => {
    if (choice.kind !== 'image') return
    await window.papertidy.stamps.remove(choice.id)
    setCustom(await window.papertidy.stamps.list())
    tools.setStamp({ kind: 'standard', name: 'Approved' })
  }

  return (
    <div className="flex items-center gap-1">
      <select
        aria-label="Stamp"
        data-testid="stamp-choice"
        className="h-7 max-w-56 rounded border bg-background px-1 text-xs"
        value={value}
        onChange={(e) => {
          const v = e.target.value
          if (v.startsWith('std:')) tools.setStamp({ kind: 'standard', name: v.slice(4) })
          else {
            const entry = custom.find((c) => c.id === v.slice(4))
            if (entry) tools.setStamp({ kind: 'image', id: entry.id, name: entry.name })
          }
        }}
      >
        <optgroup label="Standard">
          {STANDARD_STAMPS.map((n) => (
            <option key={n} value={`std:${n}`}>
              {stampLabel(n)}
            </option>
          ))}
        </optgroup>
        {custom.length > 0 && (
          <optgroup label="My stamps">
            {custom.map((c) => (
              <option key={c.id} value={`img:${c.id}`}>
                {c.name}
              </option>
            ))}
          </optgroup>
        )}
      </select>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label="Add image stamp"
        title="Add image stamp…"
        onClick={() => void add()}
      >
        <ImagePlus />
      </Button>
      {choice.kind === 'image' && (
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Remove this stamp"
          title="Remove this stamp from My stamps"
          onClick={() => void remove()}
        >
          <Trash2 />
        </Button>
      )}
    </div>
  )
}
