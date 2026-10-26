import type { CommandBus } from '../../state/commands'
import type { DocumentController } from '../../state/documents'
import type { RenderService } from '../render-service'
import { Button } from '@/components/ui/button'
import { redactDialogs } from './apply'
import { MarksReview } from './MarksReview'
import { SearchRedact } from './SearchRedact'

/** The Redact panel (M10), beside the pages while Redact is on: find and mark, review, apply. */
export function RedactPanel({
  docId,
  render,
  docs,
  commands
}: {
  docId: string
  render: RenderService
  docs: DocumentController
  commands: CommandBus
}): React.JSX.Element {
  return (
    <aside
      data-testid="redact-panel"
      aria-label="Redact"
      className="flex w-72 shrink-0 flex-col gap-3 overflow-y-auto border-l bg-background p-3 text-sm"
    >
      <MarksReview docId={docId} host={render.host} commands={commands} />
      <Button
        variant="destructive"
        size="sm"
        data-testid="redact-apply"
        onClick={() => {
          redactDialogs.open(docId, 'apply')
        }}
      >
        Apply Redactions…
      </Button>
      <div className="h-px shrink-0 bg-border" />
      <h2 className="text-sm font-medium">Search &amp; Redact</h2>
      <SearchRedact docId={docId} host={render.host} docs={docs} commands={commands} />
    </aside>
  )
}
