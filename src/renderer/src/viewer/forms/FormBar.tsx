import { useEffect, useState } from 'react'
import { Highlighter, X } from 'lucide-react'
import type { FormInfo } from '@shared/engine-types'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import type { EngineHost } from '../../engine-host/engine-host'
import { formUi, useFormUi } from './form-store'

/** Documents whose form bar was closed (this run). */
const dismissed = new Set<string>()

/**
 * The form bar (M6): the document has fields; its scripts never run; how
 * XFA is handled. Shown above the pages when there is something to say.
 */
export function FormBar({
  host,
  docId,
  version,
  actions
}: {
  host: EngineHost
  docId: string
  version: number
  /** Form actions (reset, flatten) the bar offers. */
  actions?: React.ReactNode
}): React.JSX.Element | null {
  const [info, setInfo] = useState<FormInfo | null>(null)
  const [, setClosed] = useState(0)
  const highlight = useFormUi((s) => s.highlight)
  useEffect(() => {
    let live = true
    void host.formInfo(docId).then((r) => {
      if (live && r.ok) setInfo(r.value)
    })
    return () => {
      live = false
    }
  }, [host, docId, version])

  if (!info || dismissed.has(docId) || (info.fields === 0 && info.xfa === 'none')) return null
  const pure = info.xfa === 'pure'
  return (
    <div
      role="status"
      data-testid="form-bar"
      className={cn(
        'flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b px-3 py-1.5 text-sm',
        pure
          ? 'bg-amber-100 text-amber-950 dark:bg-amber-950 dark:text-amber-100'
          : 'bg-sky-50 dark:bg-sky-950'
      )}
    >
      {pure ? (
        <span data-testid="form-bar-xfa">
          This form uses XFA, which PaperTidy can’t show or fill. Open it in Adobe Acrobat to fill it in.
        </span>
      ) : (
        <>
          <span>This document has form fields.</span>
          {info.scripts && (
            <span data-testid="form-bar-scripts" className="text-muted-foreground">
              It has scripts (calculations, checks) that PaperTidy never runs: type values as they should
              appear.
            </span>
          )}
          {info.xfa === 'hybrid' && (
            <span data-testid="form-bar-xfa" className="text-muted-foreground">
              It also has an XFA version. PaperTidy fills the standard form; your first change removes the XFA
              part, so other apps show what you typed.
            </span>
          )}
          <span className="ml-auto flex items-center gap-1">
            <Button
              variant={highlight ? 'secondary' : 'ghost'}
              size="sm"
              aria-pressed={highlight}
              onClick={() => {
                formUi.toggleHighlight()
              }}
            >
              <Highlighter /> Highlight fields
            </Button>
            {actions}
          </span>
        </>
      )}
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label="Close the form bar"
        className={pure ? 'ml-auto' : undefined}
        onClick={() => {
          dismissed.add(docId)
          setClosed((n) => n + 1)
        }}
      >
        <X />
      </Button>
    </div>
  )
}
