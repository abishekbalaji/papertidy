import type { CommandBus } from '../../state/commands'
import type { DocumentController } from '../../state/documents'
import type { RenderService } from '../render-service'
import { useDecorationDialog } from './decoration-actions'
import { WatermarkDialog } from './WatermarkDialog'
import { HeaderFooterDialog } from './HeaderFooterDialog'
import { BackgroundDialog } from './BackgroundDialog'
import { BatesDialog } from './BatesDialog'
import { useDocuments } from '../../state/documents'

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
  const fileName = useDocuments((s) => s.tabs.find((t) => t.id === open?.docId)?.handle.name ?? 'Untitled')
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
    case 'headerFooter':
    case 'pageNumbers':
      return (
        <HeaderFooterDialog
          key={`${open.kind}-${open.docId}`}
          docId={open.docId}
          fileName={fileName}
          preset={open.kind}
          host={render.host}
          docs={docs}
          commands={commands}
        />
      )
    case 'background':
      return (
        <BackgroundDialog
          key={open.docId}
          docId={open.docId}
          host={render.host}
          docs={docs}
          commands={commands}
        />
      )
    case 'bates':
      return (
        <BatesDialog
          key={open.docId}
          docId={open.docId}
          fileName={fileName}
          host={render.host}
          docs={docs}
          commands={commands}
        />
      )
    default:
      return null
  }
}
