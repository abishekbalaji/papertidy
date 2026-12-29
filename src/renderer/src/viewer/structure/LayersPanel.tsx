import { useEffect, useState } from 'react'
import { Eye, Lock, Printer } from 'lucide-react'
import { create } from 'zustand'
import { cn } from '@/lib/utils'
import type { LayerInfo } from '@shared/document/structure'
import type { CommandBus } from '../../state/commands'
import type { RenderService } from '../render-service'
import { useViews } from '../view-store'

/**
 * Print toggles per document and layer (M16, answer 3): view state for this
 * session, starting from the document's own print setting. M17 (Print)
 * renders with them; nothing is written to the file.
 */
export const useLayerPrint = create<{
  readonly byDoc: Readonly<Record<string, Readonly<Record<number, boolean>>>>
}>(() => ({ byDoc: {} }))

export const layerPrint = {
  set(docId: string, index: number, on: boolean): void {
    useLayerPrint.setState((s) => ({ byDoc: { ...s.byDoc, [docId]: { ...s.byDoc[docId], [index]: on } } }))
  },
  /** The layers to print, by MuPDF index (the toggles over the document's defaults). */
  states(docId: string, layers: readonly LayerInfo[]): Map<number, boolean> {
    const own = useLayerPrint.getState().byDoc[docId] ?? {}
    return new Map(layers.filter((l) => l.index >= 0).map((l) => [l.index, own[l.index] ?? l.printDefault]))
  },
  forget(docId: string): void {
    useLayerPrint.setState((s) => ({
      byDoc: Object.fromEntries(Object.entries(s.byDoc).filter(([k]) => k !== docId))
    }))
  }
}

/**
 * Layers (M16): each with Show (on screen) and Print. These are view
 * settings: the file isn't changed and nothing becomes unsaved.
 */
export function LayersPanel({
  docId,
  render,
  commands
}: {
  docId: string
  render: RenderService
  commands: CommandBus
}): React.JSX.Element {
  const [layers, setLayers] = useState<readonly LayerInfo[] | null>(null)
  const version = useViews((s) => s.views[docId]?.version ?? 0)
  const prints = useLayerPrint((s) => s.byDoc[docId])
  useEffect(() => {
    let live = true
    void render.host.layers(docId).then((r) => {
      if (live) setLayers(r.ok ? r.value : [])
    })
    return () => {
      live = false
    }
  }, [docId, render, version])

  // The box follows the click at once; the list reloads with the new version (or puts it back on failure).
  const show = async (index: number, visible: boolean): Promise<void> => {
    setLayers((ls) => ls?.map((x) => (x.index === index ? { ...x, visible } : x)) ?? null)
    const r = await commands.setLayerVisible(docId, index, visible)
    if (!r.ok) {
      const again = await render.host.layers(docId)
      setLayers(again.ok ? again.value : [])
    }
  }

  if (layers === null) return <p className="p-3 text-sm text-muted-foreground">Loading…</p>
  if (layers.length === 0)
    return (
      <p className="p-3 text-sm text-muted-foreground" data-testid="layers-none">
        This document has no layers.
      </p>
    )
  return (
    <div className="flex h-full flex-col" data-testid="layers-panel">
      <div className="flex shrink-0 items-center justify-end gap-3 border-b px-3 py-1 text-xs text-muted-foreground">
        <span className="flex items-center gap-1">
          <Eye className="size-3.5" /> Show
        </span>
        <span className="flex items-center gap-1">
          <Printer className="size-3.5" /> Print
        </span>
      </div>
      <ul className="min-h-0 flex-1 overflow-y-auto p-1 text-sm">
        {layers.map((l, k) => {
          if (l.index < 0)
            return (
              <li
                key={`g${k}`}
                className="px-2 py-1 text-xs font-medium text-muted-foreground"
                style={{ paddingLeft: 8 + l.depth * 14 }}
              >
                {l.name}
              </li>
            )
          const print = prints?.[l.index] ?? l.printDefault
          const why = l.locked
            ? 'The document locks this layer.'
            : l.byUsage
              ? 'The document decides when this layer shows on screen.'
              : undefined
          return (
            <li
              key={l.index}
              data-testid="layer"
              data-name={l.name}
              className="flex items-center gap-2 rounded px-2 py-1 hover:bg-accent/60"
              style={{ paddingLeft: 8 + l.depth * 14 }}
            >
              <span
                className={cn('min-w-0 flex-1 truncate', !l.visible && 'text-muted-foreground')}
                title={l.name}
              >
                {l.name}
              </span>
              {l.locked && <Lock className="size-3.5 text-muted-foreground" aria-label="Locked" />}
              <input
                type="checkbox"
                data-testid="layer-show"
                aria-label={`Show ${l.name}`}
                title={why}
                checked={l.visible}
                disabled={why !== undefined}
                onChange={(e) => {
                  void show(l.index, e.target.checked)
                }}
              />
              <input
                type="checkbox"
                data-testid="layer-print"
                aria-label={`Print ${l.name}`}
                className="mr-3"
                checked={print}
                disabled={l.locked}
                onChange={(e) => {
                  layerPrint.set(docId, l.index, e.target.checked)
                }}
              />
            </li>
          )
        })}
      </ul>
      <p className="border-t p-2 text-xs text-muted-foreground">
        These settings are for viewing and printing here; the file is not changed.
      </p>
    </div>
  )
}
