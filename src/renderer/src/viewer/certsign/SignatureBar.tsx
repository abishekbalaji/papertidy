import { useState } from 'react'
import { X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { overallVerdict } from '@shared/signing/digital-signatures'
import type { EngineHost } from '../../engine-host/engine-host'
import { ui } from '../ui-store'
import { useSignatureReport } from './signature-report'
import { VerdictIcon } from './SignaturesPanel'

/** Documents whose signature bar was closed (this run). */
const dismissed = new Set<string>()

/**
 * The signature bar (M9): above the pages of a signed document, the worst
 * verdict over its signatures and a way to the Signatures panel.
 */
export function SignatureBar({
  host,
  docId,
  version
}: {
  host: EngineHost
  docId: string
  version: number
}): React.JSX.Element | null {
  const fields = useSignatureReport(host, docId, version)
  const [, setClosed] = useState(0)
  const verdict = fields ? overallVerdict(fields) : null
  if (!verdict || dismissed.has(docId)) return null
  return (
    <div
      role="status"
      data-testid="signature-bar"
      data-level={verdict.level}
      className={cn(
        'flex shrink-0 items-center gap-2 border-b px-3 py-1.5 text-sm',
        verdict.level === 'valid'
          ? 'bg-green-50 dark:bg-green-950'
          : verdict.level === 'caution'
            ? 'bg-amber-50 dark:bg-amber-950'
            : 'bg-red-50 text-red-950 dark:bg-red-950 dark:text-red-50'
      )}
    >
      <VerdictIcon level={verdict.level} />
      <span className="min-w-0 flex-1 truncate" data-testid="signature-bar-text">
        {verdict.text}
      </span>
      <Button
        variant="ghost"
        size="sm"
        data-testid="signature-bar-open"
        onClick={() => {
          ui.setSidebarTab('signatures')
        }}
      >
        Signature Panel
      </Button>
      <Button
        variant="ghost"
        size="icon"
        className="size-7"
        aria-label="Close the signature bar"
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
