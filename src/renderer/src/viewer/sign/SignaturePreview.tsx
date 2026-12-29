import { useEffect, useMemo, useState } from 'react'
import type { AnnotColor } from '@shared/engine-types'
import type { SignaturePayload } from '@shared/signing/signatures'
import { cn } from '@/lib/utils'
import { signatureLibrary } from './signature-library'

export const colourCss = (c: AnnotColor): string =>
  c.length === 1
    ? `rgb(${Math.round((c[0] ?? 0) * 255)} ${Math.round((c[0] ?? 0) * 255)} ${Math.round((c[0] ?? 0) * 255)})`
    : `rgb(${Math.round((c[0] ?? 0) * 255)} ${Math.round((c[1] ?? 0) * 255)} ${Math.round((c[2] ?? 0) * 255)})`

/** A PNG as a data: URL (allowed by the CSP's img-src; nothing to revoke). */
function pngDataUrl(png: Uint8Array): string {
  let bin = ''
  for (let i = 0; i < png.length; i += 0x8000) bin += String.fromCharCode(...png.subarray(i, i + 0x8000))
  return `data:image/png;base64,${btoa(bin)}`
}

/** A signature drawn to fit its box: strokes as SVG, pictures as an image. */
export function PayloadPreview({
  payload,
  className
}: {
  payload: SignaturePayload
  className?: string | undefined
}): React.JSX.Element {
  const url = useMemo(() => (payload.type === 'image' ? pngDataUrl(payload.png) : null), [payload])
  if (payload.type === 'image')
    return url ? (
      <img src={url} alt="" draggable={false} className={cn('object-contain', className)} />
    ) : (
      <span className={className} />
    )
  return (
    <svg
      viewBox={`0 0 ${payload.width} ${payload.height}`}
      className={className}
      preserveAspectRatio="xMidYMid meet"
      aria-hidden
    >
      {payload.strokes.map((s, i) => (
        <polyline
          key={i}
          points={s.map((p) => `${p[0]},${p[1]}`).join(' ')}
          fill="none"
          stroke={colourCss(payload.color)}
          strokeWidth={payload.lineWidth}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ))}
    </svg>
  )
}

/** A signature as SVG elements in its own width × height units (for the placing ghost). */
export function SignatureGlyph({ payload }: { payload: SignaturePayload }): React.JSX.Element {
  const href = useMemo(() => (payload.type === 'image' ? pngDataUrl(payload.png) : null), [payload])
  if (payload.type === 'image')
    return (
      <image href={href ?? ''} width={payload.width} height={payload.height} preserveAspectRatio="none" />
    )
  return (
    <g
      fill="none"
      stroke={colourCss(payload.color)}
      strokeWidth={payload.lineWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {payload.strokes.map((s, i) => (
        <polyline key={i} points={s.map((p) => `${p[0]},${p[1]}`).join(' ')} />
      ))}
    </g>
  )
}

/** A library entry's preview, loaded on demand. */
export function SignaturePreview({
  id,
  className
}: {
  id: string
  className?: string | undefined
}): React.JSX.Element {
  const [payload, setPayload] = useState<SignaturePayload | null>(null)
  useEffect(() => {
    let live = true
    signatureLibrary.payload(id).then(
      (p) => {
        if (live) setPayload(p)
      },
      () => undefined
    )
    return () => {
      live = false
    }
  }, [id])
  return payload ? <PayloadPreview payload={payload} className={className} /> : <span className={className} />
}
