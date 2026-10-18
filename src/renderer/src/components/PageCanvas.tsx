import { useEffect, useRef, useState } from 'react'
import type { EngineHost } from '../engine-host/engine-host'

/** Tracks window.devicePixelRatio, which changes when the window moves between screens. */
function useDevicePixelRatio(): number {
  const [dpr, setDpr] = useState(() => window.devicePixelRatio)
  useEffect(() => {
    const mq = window.matchMedia(`(resolution: ${dpr}dppx)`)
    const onChange = (): void => {
      setDpr(window.devicePixelRatio)
    }
    mq.addEventListener('change', onChange)
    return () => {
      mq.removeEventListener('change', onChange)
    }
  }, [dpr])
  return dpr
}

interface Props {
  readonly host: EngineHost
  readonly docId: string
  readonly page: number
  /** 1 = 100 % (72 pt per CSS inch). */
  readonly zoom: number
}

/**
 * Renders one page at zoom × devicePixelRatio, so text is crisp on HiDPI
 * screens. M1 replaces this with the virtualized continuous viewer.
 */
export function PageCanvas({ host, docId, page, zoom }: Props): React.JSX.Element {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const dpr = useDevicePixelRatio()
  const [cssSize, setCssSize] = useState<{ w: number; h: number } | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let current = true
    const scale = zoom * dpr
    void host.renderPage(docId, page, scale, 0).then((r) => {
      const canvas = canvasRef.current
      if (!r.ok) {
        if (current) setError(r.error.message)
        return
      }
      const { bitmap, width, height } = r.value
      if (!current || !canvas) {
        bitmap.close()
        return
      }
      canvas.width = width
      canvas.height = height
      const ctx = canvas.getContext('bitmaprenderer')
      if (ctx) ctx.transferFromImageBitmap(bitmap)
      else bitmap.close()
      canvas.dataset['renderScale'] = String(scale)
      setCssSize({ w: width / dpr, h: height / dpr })
      setError(null)
    })
    return () => {
      current = false
    }
  }, [host, docId, page, zoom, dpr])

  if (error) {
    return (
      <p className="text-sm text-destructive" role="alert">
        {error}
      </p>
    )
  }
  return (
    <canvas
      ref={canvasRef}
      data-testid="page-canvas"
      className="bg-white shadow-md"
      style={cssSize ? { width: cssSize.w, height: cssSize.h } : { visibility: 'hidden' }}
      aria-label={`Page ${page + 1}`}
    />
  )
}
