import { ZoomIn, ZoomOut } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { ZOOM_MAX, ZOOM_MIN, ZOOM_STEPS } from './core/layout'
import { zoomActions } from './view-actions'
import { useViews, views } from './view-store'

const PRESETS = ZOOM_STEPS.filter((z) => z >= 0.25)

/** Zoom out / zoom level picker / zoom in. */
export function ZoomControls({ docId }: { docId: string }): React.JSX.Element | null {
  const view = useViews((s) => s.views[docId])
  if (!view) return null
  const { zoom } = view.layout
  const percent = `${Math.round(zoom * 100)}%`
  const value = view.zoomMode === 'custom' ? 'current' : view.zoomMode

  return (
    <div className="flex items-center gap-1">
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label="Zoom out"
        disabled={zoom <= ZOOM_MIN + 1e-6}
        onClick={() => {
          zoomActions.zoomOut(docId)
        }}
      >
        <ZoomOut />
      </Button>
      <select
        data-testid="zoom-select"
        aria-label="Zoom"
        title={percent}
        className="h-7 rounded-md border bg-background px-1 text-sm tabular-nums"
        value={value}
        onChange={(e) => {
          const v = e.target.value
          if (v === 'fit-width') zoomActions.fitWidth(docId)
          else if (v === 'fit-page') zoomActions.fitPage(docId)
          else if (v !== 'current') views.setZoom(docId, Number(v))
        }}
      >
        <option value="current">{percent}</option>
        <option value="fit-width">Fit width ({view.zoomMode === 'fit-width' ? percent : '…'})</option>
        <option value="fit-page">Fit page ({view.zoomMode === 'fit-page' ? percent : '…'})</option>
        {PRESETS.map((z) => (
          <option key={z} value={z}>
            {z === 1 ? 'Actual size (100%)' : `${Math.round(z * 100)}%`}
          </option>
        ))}
      </select>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label="Zoom in"
        disabled={zoom >= ZOOM_MAX - 1e-6}
        onClick={() => {
          zoomActions.zoomIn(docId)
        }}
      >
        <ZoomIn />
      </Button>
    </div>
  )
}
