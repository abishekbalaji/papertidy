import type { CommandBus } from '../../state/commands'
import type { DocumentController } from '../../state/documents'
import type { RenderService } from '../render-service'
import { useDecorationDialog } from './decoration-actions'
import { WatermarkDialog } from './WatermarkDialog'

/** The open decoration dialog (M8), if any: Watermark, Header & Footer, Background, Bates. */
export function DecorationDialogs({
  render,
  docs,
  commands
}: {
  render: RenderService
  docs: DocumentController
  commands: CommandBus
}): React.JSX.Element | null {
  const open = useDecorationDialog((s) => s.open)
  if (!open) return null
  switch (open.kind) {
    case 'watermark':
      return (
        <WatermarkDialog
          key={open.docId}
          docId={open.docId}
          host={render.host}
          docs={docs}
          commands={commands}
        />
      )
    default:
      return null
  }
}
